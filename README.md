# Self-Agent

本地个人助手。React + TypeScript 桌面网页已接入 FastAPI，支持多轮对话、文本工作区、文件修改预览、知识库、Skill、MCP 工具、提醒和邮件。也可以通过 Swagger 单独调试后端。

## 启动

在项目根目录使用 Python 3.12 的 `rag` 环境。

```powershell
conda activate rag
python -m backend
```

保持后端运行，再开一个终端，从项目根目录启动前端。首次在新机器上运行时，先在 `frontend` 下执行 `npm ci`。

```powershell
cd frontend
npm run dev
```

- [打开 Self-Agent](http://127.0.0.1:5173)
- [前端使用说明与联调测试](frontend/README.md)
- [Swagger 交互文档](http://127.0.0.1:8000/docs)
- [OpenAPI JSON](http://127.0.0.1:8000/openapi.json)
- [健康检查](http://127.0.0.1:8000/api/v1/health)

第一次使用时，在左下角「设置 → 模型」填写服务地址和 API Key，勾选可用于聊天的模型并保存。可在输入框下方切换当前对话使用的模型。未配置模型也可以在「文件工作区」直接查看和编辑文本。聊天中输入 `@` 可引用文件，默认先展示差异，点击「应用修改」后才写入。

嵌入模型可留空。未配置时，通过回形针或「知识库」上传的 TXT、Markdown 和可提取文字的 PDF 仅作为当前对话的临时附件，发送消息时会附带正文。附件不会进入向量库，刷新页面或移除附件后清空。需要长期编辑的文本请上传到「文件工作区」。

![桌面端文件修改预览，使用隔离测试数据](docs/desktop.png)

已有开发环境可以直接运行。新建环境时，运行依赖见 [requirements.txt](requirements.txt)，包含测试工具的依赖见 [requirements-dev.txt](requirements-dev.txt)。

```powershell
python -m pip install -r requirements-dev.txt
```

默认只监听本机 `127.0.0.1:8000`，支持来自 `http://localhost:5173` 和 `http://127.0.0.1:5173` 的 React 请求。当前没有用户认证，本机其他进程也能访问。请保持单进程启动，避免多个调度器同时处理到期任务。

## 可视化工作流

默认使用原生 ReAct。前端画布依赖 `@xyflow/react`，从旧版升级请在 `frontend` 同步锁文件依赖，并重启后端。启动时会在 SQLite 中补建工作流相关表。

1. 在「设置 → 高级」开启「启用自定义工作流」，进入「管理工作流」。关闭开关会隐藏聊天选择器并恢复原生 ReAct，同时保留已保存的流程和偏好。
2. 「空白画布」和右上角的「新建工作流」都只预放开始与结束节点，中间留空且不连线。也可以选择标准 ReAct、反思式 Agent、计划与执行或并行分析模板，复制已有流程或导入 JSON。
3. 点击或拖入节点，从实心端口拖至空心端口。选中节点编辑属性，选中连线可删除。点击空白处设置步数上限。单击「校验」检查连接，使用「调试」查看执行路径、耗时和输出。保存前需要将各节点连通。
4. 「保存」会更新该流程，已有引用下次运行时使用新版。「保存并启用」还会设为全局默认。聊天输入框可在跟随全局、原生 ReAct 和具体流程间切换，按会话保存在当前浏览器。自定义流程执行失败时直接报错。

![可视化工作流编辑器](docs/workflow.png)

例如，打开「标准 ReAct」，在「模型决策」选择模型。将「需要工具？」的「否」出口连到新建的大模型节点，填写检查要求，再把新节点连到结束。保留「是 → 工具执行 → 模型决策」回路，即可在回复前多做一次检查。

- 节点可通过「插入变量」引用本轮输入 `{{ start.input }}` 和已执行节点的 `{{ 节点ID.output }}`。只做文本替换，不执行用户代码。每个模型节点可以跟随会话，或指定全局已启用的模型。
- 温度系数默认跟随项目的模型配置。选择「自定义」后可用滑块单独调整该节点的温度，范围为 0 到 2。切回「默认」会移除该节点的覆盖值。
- 工具节点复用文件修改、提醒、邮件及 MCP 的授权和确认。独立 MCP 节点要求会话已选中服务，当前参数按字符串传递。子流程引用本机流程 ID，跨机器导入后请核对引用和工具权限。
- 调试使用独立输入，**会实际调用已配置的模型及检索服务，可能产生费用**。调试不写入对话、文件或提醒，不连接 MCP。只运行可信的流程，导出前请检查模板和参数是否含有隐私信息。

## Skill 管理

在左侧打开「Skill 管理」，点击「导入文件夹」，选择 [examples/polish](examples/polish) 体验文本润色。点击条目可预览文件或通过同名文件夹更新。停用后不会出现在聊天菜单，删除只移除 SQLite 里的副本。

点击聊天输入框下方的 Skill 按钮选择技能，或直接发送 `/skill polish 请润色这句话：今天我们对项目进行了一个讨论。`。每轮最多使用一个 Skill，下一轮需要再次选择。

文件夹根目录需要 UTF-8 编码的 `SKILL.md`。推荐按示例填写 YAML 头中的 name 和 description。支持 references 和 assets 子目录下的 MD、TXT 参考文件，合计最多 64 个文件、32,000 字符。调用时全部导入文本都会发送给聊天模型，请先检查内容。脚本和二进制资源不会导入或执行。

## 连接 MCP 服务

后端使用官方 Python SDK `mcp`。如从旧版升级，请在 rag 环境按上面的依赖文件安装缺少的包并重启后端。当前支持 stdio 和 Streamable HTTP 的 Tools 功能。

可以先用项目自带的[离线回声服务](tests/mcp_echo.py)体验。用激活了 rag 的终端启动后端，在「MCP 服务 → 导入 JSON」中粘贴以下配置。若系统有多个 Python，可将 command 换为 rag 中 python.exe 的绝对路径。

```json
{
  "mcpServers": {
    "本地回声": {
      "command": "python",
      "args": ["-B", "tests/mcp_echo.py"]
    }
  }
}
```

1. 导入只保存配置。核对启动命令后点击「连接」。「测试连接」会实际启动服务并在测试结束后断开。
2. 在「工具授权」中勾选 `echo` 并保存。新工具默认不授权。
3. 从输入框下方的 MCP 菜单选中「本地回声」，向支持工具调用的模型发送「请调用 echo 返回 Self-Agent」。
4. 核实服务、工具和参数后点击「允许本次」或「拒绝」。两分钟未确认会自动拒绝。批准后工具结果会传给聊天模型。

连接 HTTP 服务时填写完整 MCP 地址，支持 Bearer Token 和自定义请求头。远程地址须使用 HTTPS。本机可用 `http://127.0.0.1:端口/mcp`。暂不支持 OAuth 登录、旧版 SSE、Resources 或 Prompts。

**仅连接可信服务。** 本地进程具有当前用户的权限，启动时就能执行代码，工具授权无法隔离进程。npx、uvx 等启动器可能下载依赖。避免在命令行和 URL 中放入凭据，使用 env 或 headers。这些值明文存入本地 SQLite。配置和授权在重启后保留，需手动重新连接。请保持 API 仅在可信的本机环境中使用。

## 先试一次文本修改

不配置模型也能通过接口直接读写文件。下面的 PowerShell 示例会在 `data/workspace` 创建一个新文件，仅当内容仍是读取时的版本才会保存。

```powershell
$api = 'http://127.0.0.1:8000/api/v1'
$json = 'application/json; charset=utf-8'
$file = Invoke-RestMethod "$api/files" -Method Post -ContentType $json -Body '{"name":"demo.txt","content":"Monday"}'
$change = @{version = $file.version; content = 'Tuesday'} | ConvertTo-Json
Invoke-RestMethod "$api/files/demo.txt" -Method Put -ContentType $json -Body $change
Invoke-RestMethod "$api/files/demo.txt"
```

重复创建同名文件会返回 409。已有文件可直接用 GET 读取。也可以把自己的 TXT 或 Markdown 文件放进工作目录，或用 `POST /files/upload` 上传副本。

### 让 Agent 修改文件

1. 在 Swagger 中用 `PATCH /api/v1/settings` 配置支持工具调用的模型。默认供应商为 qwen，默认模型为 qwen-max。只提交希望变更的字段。首次需填写 `llm.api_key`，也可以在本地配置文件中填写。
2. 用 `POST /api/v1/conversations` 创建会话，取得 `id`。
3. 调用 `POST /api/v1/conversations/{id}/messages`，示例请求如下。

```json
{
  "content": "读取 demo.txt，把 Tuesday 改成 Wednesday。"
}
```

默认模式只生成建议。检查响应中 `assistant.file_edit` 的原文和新文字，确认后把整个 `file_edit` 对象原样提交到 `POST /api/v1/files/apply`。如果文件在此期间有改动，接口返回 409，需重新读取。

如需让 Agent 在本轮直接保存，发送消息时明确指定文件。

```json
{
  "content": "把 demo.txt 里的 Wednesday 改成 Thursday。",
  "editable_file": "demo.txt"
}
```

以 `assistant.edit_applied` 判断本轮是否自动写入。授权只对这一轮、这一个精确文件名有效。每轮最多替换一处唯一匹配的原文。工具必须先读后改。空文件可以从空字符串开始写入。文件内容可能随工具结果发送到所配置的模型服务，工作区只放允许模型处理的文件。

## 接口和数据

完整请求体、返回值、操作顺序见 [接口说明](docs/api.md) 和运行中的 Swagger。所有业务接口都使用 `/api/v1` 前缀，当前返回完整 JSON，未启用流式输出。

| 目录或文件 | 职责 |
| --- | --- |
| [backend/main.py](backend/main.py) | FastAPI 应用、路由、来源限制与异常处理 |
| [backend/runtime.py](backend/runtime.py) | 创建和释放数据库、知识库与调度器 |
| [backend/api](backend/api) | 按功能划分的 HTTP 接口 |
| [backend/services](backend/services) | 对话、文件、文档、邮件、时间解析及提醒 |
| [backend/agent](backend/agent) | OpenAI 兼容模型、LangGraph 和工具 |
| [backend/workflow](backend/workflow) | 流程校验、动态编译、执行、进度和确认 |
| [frontend/src/workflow](frontend/src/workflow) | 可视化画布、节点属性、模板和调试 |
| [backend/mcp](backend/mcp) | MCP 配置、连接管理、工具授权和调用确认 |
| [backend/storage.py](backend/storage.py) | SQLAlchemy 表结构及 SQLite 连接 |
| [backend/config.py](backend/config.py) | 本地配置、校验、敏感字段过滤 |
| [tests](tests) | 单元测试和接口集成测试 |
| [frontend](frontend) | React + Vite 前端 |

运行数据全部放在已被 Git 忽略的 `data/` 下。

| 路径 | 内容 |
| --- | --- |
| `data/config.yaml` | 模型、邮件及文档切块配置。首次保存时创建 |
| `data/self-agent.sqlite3` | 对话、消息、修改建议、邮件草稿、提醒、Skill、MCP 配置、工作流及全局开关 |
| `data/workspace/` | 可读写的 UTF-8 文本文件 |
| `data/vector_store/` | 既有 Chroma 的 langchain 集合 |

迁移旧项目时，先备份数据，再将旧配置中需要保留的字段放入本地配置，或从 [无凭据模板](backend/config.example.yaml) 开始。知识库相对路径以配置文件所在目录为基准。旧配置中的 `../data/vector_store` 仍指向根目录下的同一份索引。

API Key 和 SMTP 授权码如有设置，会以明文保存在本地 YAML 中。读取配置只返回是否设置，不返回密钥。不要提交或分享数据目录。如果凭据曾进入 Git 历史，请在对应服务端更换。

## 测试

```powershell
conda activate rag
python -m pytest -q
```

测试使用独立临时目录，真实运行 FastAPI、SQLite、APScheduler、LangGraph、Chroma 和文本文件读写。外部模型请求、嵌入服务及 SMTP 被替换为测试实现。接口测试不会启动长期服务，也不需要真实凭据。
