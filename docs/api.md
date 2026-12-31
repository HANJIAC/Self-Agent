# 后端接口

所有路径相对 `http://127.0.0.1:8000/api/v1`。除上传外，请求体使用 JSON。交互文档位于 [Swagger](http://127.0.0.1:8000/docs)。

## 文本工作区

| 方法 | 路径 | 请求和响应 |
| --- | --- | --- |
| GET | `/files` | 列表，含 name 和字节数 size |
| POST | `/files` | 提交 name、content，新建文件并返回原文和 version |
| POST | `/files/upload` | multipart 单个 file，保存副本 |
| GET | `/files/{name}` | 返回 name、size、content、version |
| PUT | `/files/{name}` | 提交 version、content，替换全文 |
| POST | `/files/apply` | 提交 name、version、old_text、new_text，应用一处替换 |

仅允许工作区顶层的 UTF-8 TXT 和 MD 文件，单文件最大 256 KiB。不能使用绝对路径、子目录、链接或路径跳转。API 上传后修改的是工作区副本。直接放入工作区的文件将原地更新。编辑建议使用 SHA-256 内容版本校验，拒绝过期版本、找不到原文和有多处匹配的修改。自动编辑保留 UTF-8 BOM 和纯 CRLF 文件的换行方式。

## 对话

| 方法 | 路径 | 请求和响应 |
| --- | --- | --- |
| POST | `/conversations` | 可省略请求体，或提交 title，返回会话 id |
| GET | `/conversations` | 按最后活动时间倒序列出 |
| PATCH | `/conversations/{id}` | 提交 title 重命名 |
| DELETE | `/conversations/{id}` | 删除历史消息和待确认提醒，已排程提醒保留 |
| GET | `/conversations/{id}/messages` | 默认最近 50 条，按发送顺序返回。limit 为 1–200，before 为上一页最早的消息 ID |
| POST | `/conversations/{id}/messages` | 提交 content，可选 editable_file、model、attachments、mcp_servers、workflow_id、run_id。返回 user、assistant、pending_reminders |

模型上下文使用最近 40 条用户和助手消息。每轮的来源、草稿和建议独立保存。同一会话同时只能生成一个回答，其他会话可以并行。模型失败时不写入半轮对话，也不执行拟定的编辑。

- `assistant.sources` 是本轮读取或检索到的去重文件名。
- `assistant.file_edit` 是待应用或本轮已应用的修改，未产生编辑时为 null。只有本次请求指定的 editable_file 和建议文件名完全匹配时才自动保存。
- `assistant.email_drafts` 是邮件草稿数组。核对收件人和正文后，通过 `POST /emails` 逐个发送。
- `pending_reminders` 只包含本轮新建议。完整待办列表可查询 `GET /reminders?status=pending`。

## 工作流

全局开关默认关闭。发送消息省略 `workflow_id` 时跟随全局，指定 `"react"` 强制使用原生 ReAct，指定流程 ID 只覆盖这一轮。关闭开关后保留选择，显式请求自定义流程会收到 409。流程缺失、运行失败或确认被拒绝时不会自动改用其他流程。

| 方法 | 路径 | 用法 |
| --- | --- | --- |
| GET | `/workflows` | 返回 enabled、default_id 和 items |
| PUT | `/workflows/enabled` | `{"enabled":true}` 开启高级选项 |
| PUT | `/workflows/default` | `{"workflow_id":"流程 ID"}`，传 null 恢复原生默认 |
| POST | `/workflows` | 提交完整定义，校验通过后返回 id。可附加 `?activate=true` 设为默认 |
| GET / PUT / DELETE | `/workflows/{id}` | 读取、替换或删除。默认流程和被引用的子流程不可直接删除 |
| POST | `/workflows/validate` | 只校验定义，更新时传 `?key=当前流程ID` 检测递归。成功返回 204 |
| POST | `/workflows/debug` | 提交 definition、content 和 run_id，返回 answer、events 和 tokens。真实请求模型，无会话持久化和 MCP 绑定 |
| GET | `/workflows/runs/{run_id}` | 运行中轮询节点事件、模型报告的 tokens 和待确认 question。结束后清除 |
| POST | `/workflows/runs/{run_id}/decision` | 提交 question 中的 key 和布尔值 approved。拒绝或 120 秒未确认终止运行 |

聊天和调试的 HTTP 请求均等待运行结束。含用户确认节点时须并行轮询。每次运行建议生成新 UUID，聊天省略 run_id 会使用会话 ID。MCP 仍通过下文的独立接口确认。

以下定义可以从画布导入，不需要模型即可返回格式化文本。

```json
{
  "version": 1, "name": "文本示例", "max_steps": 32,
  "nodes": [
    {"id":"start","kind":"start","label":"开始","x":0,"y":0},
    {"id":"format","kind":"prompt","label":"格式化","x":0,"y":150,"prompt":"收到 {{ start.input }}"},
    {"id":"end","kind":"end","label":"结束","x":0,"y":300}
  ],
  "edges": [
    {"source":"start","target":"format","port":"next"},
    {"source":"format","target":"end","port":"next"}
  ]
}
```

- 单个流程最多 64 个节点、128 条边。开始和结束各一个。普通出口为 next，判断和循环使用 yes/no。变量通过 `{{ 节点ID.output }}` 读取本轮最新值。并行节点连接 2 至 4 个独立模型节点，再汇入同一个合并节点。
- llm 节点省略 temperature 或传 null 时继承项目模型配置，显式指定 0 到 2 之间的数字时只覆盖该节点。0 是有效的自定义值。
- 工具循环使用 llm → condition（mode 为 calls）→ yes 到 tools，no 到后续处理。tools.allowed 可缩小工具范围。独立 mcp 节点的 ref 使用服务工具列表中的 alias，arguments 为字符串模板字典。subflow.ref 为已保存的子流程 ID。
- 步数默认 32，最多 100，包含子流程和并行分支。进入下一个节点前检查 10 分钟和累计 20 万个已报告 token 的上限，正在进行的请求仍可能完成。调试与对话都应使用可信的流程定义。

## MCP 服务

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/mcp/servers` | 服务列表、配置版本 revision、连接状态、工具、授权与本次运行最近 40 条事件。env 和 headers 仅返回键名 |
| POST | `/mcp/servers` | 保存单个配置，返回 201，不启动服务 |
| POST | `/mcp/import` | 提交 `{"mcpServers":{"demo":{"command":"python","args":["-B","tests/mcp_echo.py"]}}}`。每批 1–50 个，同名冲突整批回滚 |
| PATCH | `/mcp/servers/{id}` | 断开后提交完整配置，清空工具授权。目标未变时省略 env 或 headers 保留原值，传空对象清除 |
| DELETE | `/mcp/servers/{id}` | 断开并移除配置 |
| POST | `/mcp/servers/{id}/test` | 提交 `{"revision":"当前版本","confirmed":true}`，实际连接并读取工具数量，随后关闭 |
| POST | `/mcp/servers/{id}/connect` | 同上，保留连接。初始化超时 20 秒 |
| POST | `/mcp/servers/{id}/disconnect` | 关闭连接并拒绝待确认调用 |
| GET | `/mcp/servers/{id}/tools` | 当前连接发现的工具及其输入 schema |
| PATCH | `/mcp/servers/{id}/tools` | 以 `{"allowed":["echo"]}` 替换授权列表，空数组取消全部 |
| GET | `/mcp/pending/{conversation_id}` | 获取当前会话等待确认的调用、服务名和参数 |
| POST | `/mcp/decisions/{id}` | 传 `{"conversation_id":"会话 ID","approved":true}` 批准该调用，false 拒绝。过期、重复或会话不符返回 409 |

单个配置包含 name 和 transport。stdio 使用 command、args 字符串数组、cwd 和 env 字典；http 使用 url 和 headers 字典。请求头和环境变量明文保存，命令及参数会显示在界面中。

发送聊天消息时可选传 `mcp_servers` 服务 ID 数组，默认空数组。每轮最多 32 个服务、100 个 MCP 工具。消息请求等待完整回答，客户端需并行轮询待确认调用。确认等待 120 秒，执行等待 30 秒。执行超时无法保证远端操作已取消，请先核实结果。工具文本最多返回 32,000 个字符，二进制内容不转发。

## Skill

| 方法 | 路径 | 用途 |
| --- | --- | --- |
| GET | `/skills` | 列出名称、描述、状态及文件路径 |
| GET | `/skills/{name}` | 获取详情和 files 文本映射 |
| POST | `/skills` | multipart 重复字段 files，文件名使用相对于技能目录的路径，新建时默认启用 |
| PUT | `/skills/{name}` | 同名技能整体替换，保留启用状态 |
| PATCH | `/skills/{name}` | 传入 `{"enabled":false}` 停用，传 true 启用 |
| DELETE | `/skills/{name}` | 删除已导入的技能 |

向聊天接口提交以 `/skill 名称` 开头的 content 可在本轮使用该技能。技能不存在返回 404，停用或重复导入返回 409。原始命令保留在聊天记录里，调用时临时加入的指令和参考资料不会作为消息正文保存。

## 知识库

| 方法 | 路径 | 请求和响应 |
| --- | --- | --- |
| POST | `/knowledge/documents` | multipart 重复字段 files，支持 UTF-8 TXT、MD、可提取文字的 PDF |
| GET | `/knowledge/documents` | 来源文件名和文本块数 |
| POST | `/knowledge/search` | 提交 query，limit 默认为 4，最多 20。返回 source、content 和从 0 起算的 PDF 页码 page |
| POST | `/knowledge/summary` | 提交 source，按原文分段总结并合并结果 |
| DELETE | `/knowledge/documents?source=demo.txt` | 仅删除该来源的向量索引 |
| DELETE | `/knowledge?confirm=true` | 清空当前 langchain 集合，保留其他集合和工作区原文 |

知识库与文本工作区相互独立。知识库接收上传时的内容，工作区修改不会自动重建向量。更新索引时先移除旧来源，再上传新版本。同名文件返回 409。每批最多 10 个文件、合计 20 MiB、4096 块。整篇总结上限 12 万字符，旧索引若缺少块序信息，无法保证完整还原原文顺序。

成功索引时返回 201 和文档数组。未配置嵌入模型、嵌入请求失败或指定 `?context_only=true` 时，上传返回 200 和包含 `notice`、`attachments` 的对象。每个附件包含文件名 `source`、提取的 `text` 和截断标记 `truncated`。临时附件不写入工作区或向量库。发消息时在 `attachments` 中传入需要参考的附件，最多 10 个，正文合计不超过 32,000 字符。附件原文只用于当轮推理，后续提问需要再次附带。正常的问答记录仍会保存。

建立索引和非空库检索会将相关文本发送给嵌入服务。总结和发送带附件的消息会将材料发送给聊天模型。使用已有索引时，需保持嵌入模型及向量维度一致。

## 提醒与邮件

| 方法 | 路径 | 请求和响应 |
| --- | --- | --- |
| POST | `/reminders` | 提交 task、time 和可选的 recipient，返回待确认提醒 |
| GET | `/reminders` | 可按 status、conversation_id、unread 过滤 |
| POST | `/reminders/{id}/confirm` | 确认后才进入排程 |
| DELETE | `/reminders/{id}` | 取消待确认或已排程的提醒，保留取消记录 |
| POST | `/reminders/{id}/read` | 标记已触发的提醒为已读 |
| POST | `/emails` | 提交 subject、body、可选的 recipient，立即通过 SMTP 发送 |

时间按后端所在电脑的本地时区解析，支持 `明天下午3点`、`后天10点半`、`15:30` 和 `2030-01-02 15:30:00`。仅提供时刻且今天已过时会顺延一天。有明确日期的过期时间会被拒绝。建议生成时就固定 scheduled_at，确认前请核对。

提醒状态依次为 pending、scheduled、triggered，前两种可以转为 cancelled。查询 `GET /reminders?unread=true` 读取通知，读取本身不会清除通知。进程退出期间无法实时触发，重启后补执行已过期的排程。邮件发送和站内通知独立，缺少配置时 delivery 为 skipped，投递失败为 failed。若进程在投递中退出，下次启动将状态标为 unknown，不自动重发。

邮件接口实际投递，收件人留空使用默认收件人。端口 465 使用 SMTP SSL，其他端口使用 STARTTLS。模型仅生成邮件草稿。

## 设置与健康检查

| 方法 | 路径 | 功能 |
| --- | --- | --- |
| GET | `/health` | 服务可用时返回 status 为 ok，不请求外部服务 |
| GET | `/settings` | 读取不含凭据的配置 |
| POST | `/settings/models` | 提交 provider、base_url 和 api_key，查询兼容服务的 `GET /models`，返回去重排序后的模型 ID 数组，不写入配置 |
| PATCH | `/settings` | 深度合并提交的字段，并原子替换本地配置文件 |

- `llm` 支持 provider、model、enabled_models、base_url、api_key 和 embedding。qwen、deepseek 可省略 base_url，其他 OpenAI 兼容服务需填写。查询模型列表时，只有目标地址与保存的地址相同才可复用本地密钥。
- `llm.enabled_models` 为非空模型 ID 数组。旧配置沿用原模型。取消默认模型时，列表第一项成为默认模型。发消息时可传 `model` 指定本轮使用的已启用模型，省略时使用 `llm.model`，未启用的模型返回 422。
- `llm.embedding` 支持 model、base_url、api_key。model 留空停用嵌入，同地址可沿用聊天密钥，不同地址必须单独配置。切换端点时原凭据会清除，除非在同一请求中显式填写。只读字段 `llm.embedding_configured` 表示模型、地址和密钥均已提供，服务是否接受请求以实际调用为准。
- `email` 支持 smtp_server、smtp_port、username、password、default_recipient。password 填 SMTP 授权码。
- `kb` 可修改 chunk_size 与 chunk_overlap，后者必须小于前者。接口不能更改存储目录。
- 省略字段保留其值，给密钥字段传空字符串可清除。GET 返回的 api_key_set 和 password_set 只用于展示，不应回传到 PATCH。

## 错误处理

业务错误使用 `{"detail":"原因"}`。字段校验错误使用 detail 数组，包含 loc、msg 和 type。404 表示资源不存在，409 表示版本、状态、配置或并发冲突，413 表示超限，415 表示不支持的文档格式，422 表示参数或内容不合法，502 表示模型、嵌入或 SMTP 等操作失败。
