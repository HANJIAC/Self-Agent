import assert from 'node:assert/strict'
import { join } from 'node:path'
import { chromium } from 'playwright-core'
import { createServer } from 'vite'

const server = await createServer({ server: { host: '127.0.0.1', port: 15173, strictPort: true } })
let browser
try {
  await server.listen()
  browser = await chromium.launchPersistentContext(process.env.TEST_PROFILE, {
    timeout: 12000,
    viewport: { width: 1440, height: 900 },
    locale: 'zh-CN',
    executablePath:
      process.env.EDGE_PATH ||
      String.raw`C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe`,
    headless: true,
    args: [
      '--disable-background-networking',
      '--disable-component-update',
      '--no-first-run',
      '--disable-sync',
      '--disable-gpu',
      '--disable-gpu-compositing',
    ],
  })
  console.log('Browser ready')
  const page = browser.pages()[0] || (await browser.newPage())
  const errors = []
  page.on('pageerror', (e) => {
    errors.push(e.message)
    console.log('Page error:', e.message)
  })
  page.on('console', (msg) => {
    if (
      msg.type() === 'error' ||
      (msg.type() === 'warning' && msg.text().includes('[React Flow]'))
    ) {
      errors.push(msg.text())
      console.log(msg.text())
    }
  })
  page.setDefaultTimeout(6000)
  const shot = (name) => page.screenshot({ path: join(process.env.TEMP, name + '.png') })
  const click = (name) => page.getByRole('button', { name, exact: true }).first().click()
  const close = () => page.keyboard.press('Escape')
  const prompt = page.locator('#prompt')
  async function checkFontSizes(selectors) {
    const sizes = () =>
      page.evaluate(
        (targets) =>
          targets.map((selector) => getComputedStyle(document.querySelector(selector)).fontSize),
        selectors,
      )
    const original = page.viewportSize()
    await page.setViewportSize({ width: 1256, height: 879 })
    const small = await sizes()
    await page.setViewportSize({ width: 2515, height: 1316 })
    assert.deepEqual(await sizes(), small)
    await page.setViewportSize(original)
  }
  await page.addInitScript(() => localStorage.setItem('cyberhjc.model.demo', 'old-model'))
  await page.goto('http://127.0.0.1:15173')
  try {
    await page.getByText('实验部分有两项待办。').waitFor()
    assert.equal(await page.title(), 'Self-Agent')
    assert.equal((await page.locator('.sidebar-brand').innerText()).trim(), 'Self-Agent')
    assert.equal(
      await page.evaluate(() => localStorage.getItem('self-agent.model.demo')),
      'old-model',
    )
    assert.equal(await page.evaluate(() => localStorage.getItem('cyberhjc.model.demo')), null)
    await prompt.fill('把整理对比表格的截止时间改到下周一。')
    await prompt.press('Enter')
    await page.getByText('应用修改').first().waitFor()
    await page.waitForTimeout(350)
    await prompt.focus()
    await shot('desktop')
    assert.equal(await page.getByTitle('选择工作流').count(), 0)
    await click('设置')
    await click('高级')
    const advanced = page.getByLabel('启用自定义工作流')
    await advanced.click()
    await click('管理工作流')
    await page.getByText('创建工作流').waitFor()
    await shot('workflows')
    await click('新建工作流')
    await page.getByText('2 个节点 · 0 条连线').waitFor()
    await page.getByTitle('返回工作流列表').click()
    await page.getByText('标准 ReAct', { exact: true }).click()
    const step = (key) => page.locator('.react-flow__node[data-id="' + key + '"]')
    await step('agent').waitFor()
    await page.waitForFunction(
      () => document.querySelector('.react-flow__edge-path')?.getTotalLength() > 0,
    )
    await page.waitForTimeout(300)
    await shot('workflow')
    const tempMode = page.getByLabel('温度系数')
    const slider = page.getByLabel('自定义温度值')
    assert.equal(await tempMode.inputValue(), 'default')
    assert.equal(await slider.count(), 0)
    await tempMode.selectOption('custom')
    await slider.press('Home')
    assert.equal(await slider.inputValue(), '0')
    await tempMode.selectOption('default')
    assert.equal(await slider.count(), 0)
    assert.equal(await page.locator('.react-flow__edge').count(), 5)
    await step('end').click()
    await page.getByLabel('返回模板').fill('自定义答复 · ')
    await page.getByLabel('插入变量').selectOption('agent.output')
    await click('校验')
    await page.getByText('校验通过').waitFor()
    await click('调试')
    await page.getByLabel('测试输入').fill('测试工作流')
    await click('运行调试')
    await page.getByText('自定义答复 · 收到消息', { exact: true }).waitFor()
    await shot('workflow-debug')
    await click('保存并启用')
    await page.getByText('已保存并设为全局默认').waitFor()
    await page.getByTitle('返回工作流列表').click()
    await page.getByText('空白画布', { exact: true }).click()
    await page.getByText('2 个节点 · 0 条连线').waitFor()
    await step('start').waitFor()
    await step('end').waitFor()
    await shot('workflow-blank')
    const surface = page.locator('.wf-stage')
    const size = await surface.boundingBox()
    await page
      .locator('.wf-palette')
      .getByText('提示词模板')
      .dragTo(surface, { targetPosition: { x: size.width / 2, y: size.height / 2 } })
    await page.getByLabel('模板内容').fill('测试：{{ start.input }}')
    const mid = page.locator('.react-flow__node[data-id^="prompt_"]')
    async function wire(a, b) {
      const start = await a.locator('.react-flow__handle.source').boundingBox()
      const end = await b.locator('.react-flow__handle.target').boundingBox()
      await page.mouse.move(start.x + start.width / 2, start.y + start.height / 2)
      await page.mouse.down()
      await page.mouse.move(end.x + end.width / 2, end.y + end.height / 2, { steps: 12 })
      await page.mouse.up()
    }
    await wire(step('start'), mid)
    await wire(mid, step('end'))
    await page.getByText('3 个节点 · 2 条连线').waitFor()
    await page.getByTitle('撤销').click()
    await page.getByText('3 个节点 · 1 条连线').waitFor()
    await page.getByTitle('重做').click()
    await page.getByLabel('工作流名称').fill('独立模板')
    await click('保存')
    await page.getByText('已保存', { exact: true }).waitFor()
    await page.getByTitle('返回工作流列表').click()
    await page.getByRole('button', { name: '独立模板', exact: true }).click()
    await page.getByText('3 个节点 · 2 条连线').waitFor()
    await page.waitForFunction(
      () => document.querySelectorAll('.react-flow__edge-path').length === 2,
    )
    const beforeMove = await mid.boundingBox()
    const cx = beforeMove.x + beforeMove.width / 2
    const cy = beforeMove.y + beforeMove.height / 2
    await page.mouse.move(cx, cy)
    await page.mouse.down()
    await page.mouse.move(cx + 80, cy, { steps: 8 })
    await page.mouse.up()
    assert.ok((await mid.boundingBox()).x > beforeMove.x + 50)
    await page.getByTitle('撤销').click()
    await page.getByTitle('返回工作流列表').click()
    await page.getByTitle('返回高级设置').click()
    await close()
    await click('新建对话')
    await page.getByTitle('选择工作流').click()
    await click('独立模板')
    await prompt.fill('会话选择')
    await prompt.press('Enter')
    await page.getByText('测试：会话选择', { exact: true }).waitFor()
    await page.getByTitle('选择工作流').click()
    await click('跟随全局 · 标准 ReAct')
    await prompt.fill('测试全局')
    await prompt.press('Enter')
    await page.getByText('自定义答复 · 收到消息', { exact: true }).waitFor()
    await click('设置')
    await click('高级')
    await advanced.click()
    await page.getByTitle('选择工作流').waitFor({ state: 'hidden' })
    await close()
    await page.locator('.chat-row').getByText('修改组会记录').click()
    const brand = await page.locator('aside .sidebar-brand').boundingBox()
    const toolbar = await page.locator('.toolbar').boundingBox()
    assert.equal(toolbar.y, 0)
    assert.equal(brand.y, 0)
    assert.equal(brand.height, toolbar.height)
    assert.ok(await page.locator('aside .sidebar-brand img').isVisible())
    assert.ok(
      (await page.getByRole('button', { name: '新建对话' }).boundingBox()).y >= brand.height,
    )
    await checkFontSizes(['.user', '.markdown', '.diff-line code', '.chat-row button'])
    await page.setViewportSize({ width: 1280, height: 800 })
    assert.equal(await page.evaluate(() => document.body.scrollWidth), 1280)
    await page.getByTitle('切换侧边栏').click()
    await page.locator('aside').waitFor({ state: 'hidden' })
    await page.getByTitle('切换侧边栏').click()
    await page.setViewportSize({ width: 1440, height: 900 })
    await page.locator('aside').waitFor()
    await page.getByTitle('展开修改').click()
    await page.locator('dialog').getByText('应用修改').click()
    await page.locator('dialog').getByText('已应用修改').waitFor()
    await close()
    await click('文件工作区')
    await page.locator('dialog .list-item').first().click()
    await page.locator('.editor').waitFor()
    assert.match(await page.locator('.editor').inputValue(), /下周一前/)
    await click('返回列表')
    await click('新建文件')
    await page.getByLabel('文件名').fill('notes.md')
    await page.locator('.editor').fill('notes')
    await click('保存')
    await page.getByText('已保存', { exact: true }).waitFor()
    await page.locator('.editor').fill('edit')
    await click('保存')
    await page.getByText('已保存', { exact: true }).waitFor()
    await click('在对话中引用')
    assert.match(await prompt.inputValue(), /notes.md/)
    await prompt.fill('@not')
    await prompt.press('Tab')
    assert.equal(await prompt.inputValue(), '@notes.md ')
    await page.locator('.composer input[type=file]').setInputFiles({
      name: 'attachment.txt',
      mimeType: 'text/plain',
      buffer: Buffer.from('text file'),
    })
    await page.waitForFunction(() =>
      document.querySelector('#prompt').value.includes('@attachment.txt'),
    )
    await click('知识库')
    await page.getByText('暂无文档').waitFor()
    await page.locator('dialog input[type=file]').setInputFiles({
      name: 'knowledge.txt',
      mimeType: 'text/plain',
      buffer: Buffer.from('测试知识片段'),
    })
    await page.locator('.list-item').getByText('knowledge.txt').waitFor()
    await page.getByLabel('检索文档').fill('知识')
    await click('检索')
    await page.getByText('测试知识片段').waitFor()
    await click('总结')
    await page.locator('.results').getByText('收到消息').waitFor()
    page.once('dialog', (dialog) => dialog.accept())
    await page.getByTitle('移除 knowledge.txt').click()
    await page.getByText('暂无文档').waitFor()
    await page.locator('dialog input[type=file]').setInputFiles({
      name: 'new.txt',
      mimeType: 'text/plain',
      buffer: Buffer.from('isolated test data'),
    })
    await page.locator('.list-item').getByText('new.txt').waitFor()
    page.once('dialog', (dialog) => dialog.accept())
    await click('清空知识库')
    await page.getByText('暂无文档').waitFor()
    await close()
    await click('提醒')
    await shot('reminders')
    const filter = await page.getByLabel('提醒状态').boundingBox()
    const create = await page.getByRole('button', { name: '新建提醒' }).boundingBox()
    assert.equal(filter.height, create.height)
    assert.equal(filter.y, create.y)
    await click('新建提醒')
    await page.getByLabel('提醒内容').fill('检查代码')
    await page.getByLabel('提醒时间').fill('明天10点')
    await click('创建待确认提醒')
    await click('确认提醒')
    await page.locator('.reminder').waitFor({ state: 'hidden' })
    await page.getByLabel('提醒状态').selectOption('scheduled')
    page.once('dialog', (dialog) => dialog.accept())
    await click('取消提醒')
    await page.locator('.reminder').waitFor({ state: 'hidden' })
    await close()
    await click('设置')
    await page.getByLabel('服务地址', { exact: true }).fill('https://mock.example/v1')
    await page.getByLabel('API Key', { exact: true }).fill('dummy')
    const option = (name) => page.getByRole('checkbox', { name, exact: true })
    const search = page.getByLabel('搜索或添加模型')
    await search.fill('SECOND')
    await option('second-model').check()
    assert.equal(await option('offline').count(), 0)
    await search.clear()
    await option('offline').check()
    await page.getByTitle('设为默认模型 offline').click()
    await click('刷新列表')
    await option('other').waitFor()
    assert.equal(await option('second-model').isChecked(), true)
    await shot('models')
    await click('保存模型设置')
    await page.locator('.model').getByText('offline').waitFor()
    await click('新建对话')
    await page.getByText('有什么可以帮你？').waitFor()
    await shot('welcome')
    await checkFontSizes([
      'html',
      '.toolbar h1',
      '.welcome h2',
      'aside nav button',
      '#prompt',
      '.status button',
    ])
    await page.getByTitle('切换对话模型').click()
    await shot('model-menu')
    assert.equal(await page.locator('.model-menu').getByText('other').count(), 0)
    await page.locator('.model-menu').getByText('second-model').click()
    await click('知识库')
    await page.getByText(/未配置嵌入模型，上传的文件/).waitFor()
    await shot('context-upload')
    await page.locator('dialog input[type=file]').setInputFiles({
      name: '周报.md',
      mimeType: 'text/markdown',
      buffer: Buffer.from('context-only-sample'),
    })
    await page.getByTitle('移除附件 周报.md').waitFor()
    await page.locator('.composer input[type=file]').setInputFiles({
      name: '笔记.txt',
      mimeType: 'text/plain',
      buffer: Buffer.from('x'.repeat(35000)),
    })
    await page.locator('.context-attachments').getByText(/仅前/).waitFor()
    await page.getByTitle('移除附件 笔记.txt').click()
    await prompt.fill('问候')
    await shot('chat-context')
    await prompt.press('Enter')
    await page.getByText('收到临时附件').waitFor()
    await page.getByTitle('移除附件 周报.md').click()
    await click('Skill 管理')
    page.once('dialog', (d) => d.accept())
    await page.locator('dialog input[type=file]').setInputFiles(process.env.TEST_SKILL)
    await page.getByLabel('查看 Skill 文件').selectOption('references/example.txt')
    await page.getByText('skill-example-text').waitFor()
    await click('返回列表')
    await shot('skills')
    await click('停用')
    await click('启用')
    await page.getByRole('button', { name: '停用' }).waitFor()
    await close()
    await page.getByTitle('调用 Skill').click()
    await page
      .locator('.skill-menu')
      .getByRole('button', { name: /polish/ })
      .click()
    assert.equal(await prompt.inputValue(), '/skill polish ')
    await prompt.press('Enter')
    await page.getByText('已应用润色技能').waitFor()
    await click('Skill 管理')
    page.once('dialog', (d) => d.accept())
    await page.getByTitle('删除 Skill polish').click()
    await page.getByText(/暂无 Skill/).waitFor()
    await close()
    await page.locator('.toast').waitFor({ state: 'hidden' })
    await click('MCP 服务')
    await click('添加服务')
    await page.getByLabel('服务名称').fill('本地回声')
    await page.getByLabel('连接方式').selectOption('stdio')
    await page.getByLabel('启动程序').fill(process.env.TEST_PYTHON)
    await page.getByLabel(/启动参数/).fill(JSON.stringify(['-B', process.env.TEST_ECHO]))
    await click('保存服务')
    page.once('dialog', (d) => d.accept())
    await click('连接')
    await click('工具授权')
    await page.getByRole('checkbox', { name: 'echo' }).check()
    await click('保存授权')
    await page.getByText('已保存工具授权').waitFor()
    await page.getByText(/已授权 1/).waitFor()
    await shot('mcp')
    await close()
    await page.getByTitle('选择 MCP 服务').click()
    await page.locator('.mcp-menu').getByText('本地回声').click()
    await prompt.fill('测试 MCP')
    await prompt.press('Enter')
    await page.locator('.mcp-approval').waitFor()
    await shot('mcp-approval')
    await click('允许本次')
    await page.getByText('MCP 回声验证成功').waitFor()
    await click('MCP 服务')
    await click('断开')
    await page.getByText('已断开连接').waitFor()
    page.once('dialog', (d) => d.accept())
    await page.getByTitle('删除服务 本地回声').click()
    await page.getByText('服务已删除').waitFor()
    await close()
    await click('知识库')
    await page.getByText('暂无文档').waitFor()
    await close()
    await prompt.fill('拟定邮件')
    await prompt.press('Enter')
    await click('核对邮件 · 周报')
    page.once('dialog', (dialog) => dialog.accept())
    await click('确认发送')
    await page.getByText('已发送 · 周报').waitFor()
    await page.locator('.model').getByText('second-model').waitFor()
    await click('设置')
    await option('other').waitFor()
    assert.equal(await option('second-model').isChecked(), true)
    assert.equal(await page.getByLabel('API Key', { exact: true }).inputValue(), '')
    await option('second-model').uncheck()
    await option('offline').uncheck()
    assert.equal(await page.getByRole('button', { name: '保存模型设置' }).isDisabled(), true)
    await search.fill('manual-model')
    await click('添加')
    assert.equal(await option('manual-model').isChecked(), true)
    await option('manual-model').uncheck()
    await option('offline').check()
    await click('保存模型设置')
    await page.locator('.model').getByText('offline').waitFor()
    await page.getByTitle('重命名会话').click()
    await page.getByLabel('会话标题').fill('测试会话')
    await click('保存')
    await page.locator('h1').getByText('测试会话').waitFor()
    await page.getByTitle('更多会话操作').click()
    await click('删除对话')
    await click('确认删除')
    await page.getByText('有什么可以帮你？').waitFor()
    await page.keyboard.press('Control+k')
    await page.getByPlaceholder('输入对话标题').fill('修改组会记录')
    await page.keyboard.press('Enter')
    await page.getByText('已应用修改').waitFor()
    assert.deepEqual(errors, [])
    console.log('Browser workflow passed')
  } catch (e) {
    console.error((await page.locator('body').innerText()).slice(-550))
    await shot('failure')
    throw e
  }
} finally {
  await browser?.close()
  await server.close()
}
