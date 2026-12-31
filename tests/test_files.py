import codecs
import os

import pytest

from backend.errors import ServiceError
from backend.services.files import MAX_BYTES, TextEdit, Workspace

URL = "/api/v1/files"


@pytest.mark.parametrize(
    "name",
    [
        "../bad.txt",
        "C:\\note.txt",
        "/tmp/out.txt",
        "\\\\server\\share\\a.txt",
        "note.txt:extra.md",
        ".hidden.txt",
        "nul.txt",
        "abc.pdf",
        "a.py",
        "abc.txt ",
        "abc.txt/../def.md",
        "a.txt\x00.md",
    ],
)
def test_invalid_paths(services, name):
    with pytest.raises(ServiceError):
        services.files.create(name, b"test")


def test_file_lifecycle(client, tmp_path):
    response = client.post(URL, json={"name": "计划.txt", "content": "初稿"})
    assert response.status_code == 201
    file = response.json()
    assert client.get(URL).json() == [{"name": "计划.txt", "size": 6}]
    path = URL + "/计划.txt"
    assert client.get(path).json() == file
    assert client.post(URL, json={"name": "计划.txt", "content": "覆盖"}).status_code == 409
    change = {"content": "新文本", "version": file["version"]}
    updated = client.put(path, json=change)
    assert updated.status_code == 200
    assert updated.json()["version"] != file["version"]
    assert client.put(path, json=change).status_code == 409
    assert (tmp_path / "workspace/计划.txt").read_text(encoding="utf8") == "新文本"
    assert client.get(URL + "/不存在.txt").status_code == 404


def test_upload_and_apply_with_utf8_bom_and_crlf(client, tmp_path):
    data = codecs.BOM_UTF8 + b"first\r\nsecond\r\n"
    response = client.post(URL + "/upload", files={"file": ("a.md", data)})
    assert response.status_code == 201
    edit = {
        "name": "a.md",
        "old_text": "first\nsecond",
        "new_text": "1\n2",
        "version": response.json()["version"],
    }
    assert client.post(URL + "/apply", json=edit).status_code == 200
    assert (tmp_path / "workspace/a.md").read_bytes() == codecs.BOM_UTF8 + b"1\r\n2\r\n"
    assert client.post(URL + "/apply", json=edit).status_code == 409


@pytest.mark.parametrize(
    "content,code",
    [(b"\x00", 422), (b"\xff", 422), (b"x" * (MAX_BYTES + 1), 413)],
    ids=["binary", "encoding", "oversized"],
)
def test_bad_upload(client, content, code):
    assert client.post(URL + "/upload", files={"file": ("a.txt", content)}).status_code == code
    assert not client.get(URL).json()


@pytest.mark.parametrize("old,new", [("A", "C"), ("missing", "C"), ("AB", "AB"), ("", "append")])
def test_ambiguous_missing_or_unchanged(services, old, new):
    file = services.files.create("test.txt", b"ABA")
    edit = TextEdit(name=file.name, old_text=old, new_text=new, version=file.version)
    with pytest.raises(ServiceError):
        services.files.apply(edit)
    assert services.files.read(file.name).content == "ABA"


def test_blank_file_and_overlapping_occurrences(services):
    blank = services.files.create("new.txt", b"")
    change = TextEdit(name=blank.name, version=blank.version, old_text="", new_text="aaa")
    file = services.files.apply(change)
    assert file.content == "aaa"
    ambiguous = TextEdit(name=blank.name, version=file.version, old_text="aa", new_text="b")
    with pytest.raises(ServiceError):
        services.files.apply(ambiguous)


def test_reject_hardlink(tmp_path):
    workspace = Workspace(tmp_path / "workspace")
    target = tmp_path / "private.txt"
    target.write_text("secret")
    os.link(target, workspace.root / "link.txt")
    assert not workspace.list()
    with pytest.raises(ServiceError):
        workspace.read("link.txt")
    assert target.read_text() == "secret"


def test_failed_replace_leaves_no_partial_file(services, monkeypatch):
    file = services.files.create("a.txt", b"old")

    def fail(*args):
        raise PermissionError()

    monkeypatch.setattr(os, "replace", fail)
    with pytest.raises(PermissionError):
        services.files.update("a.txt", file.version, "new")
    assert list(services.files.root.iterdir()) == [services.files.root / "a.txt"]
    assert services.files.read("a.txt") == file
