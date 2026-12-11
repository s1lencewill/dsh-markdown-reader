// Optional: make Playwright, React 18 and React DOM 18 available via NODE_PATH.
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const require = createRequire(import.meta.url)
const { chromium } = require('playwright')
const client = fileURLToPath(new URL('../lib/client.cjs', import.meta.url))
const browser = await chromium.launch({ channel: 'msedge' })
try {
  const page = await browser.newPage({ viewport: { width: 1100, height: 700 } })
  const paragraphs = 'A paragraph in this section.\n\n'.repeat(30)
  const original = '# Start\n\n' + paragraphs + '## Results\n\n' + paragraphs + '## End\n\n' + paragraphs
  let content = original
  await page.route('http://reader.test/**', route => {
    const path = new URL(route.request().url()).pathname
    if (path === '/') return route.fulfill({ contentType: 'text/html', body: '<!doctype html><div id="mount"></div>' })
    if (path === '/md-reader/read' || path === '/md-reader/stat') {
      return route.fulfill({ json: { ok: true, value: { content, mtime: 1, size: content.length } } })
    }
    return route.fulfill({ status: 404 })
  })
  async function mount() {
    await page.goto('http://reader.test/')
    for (const pkg of ['react', 'react-dom']) {
      await page.addScriptTag({ path: join(dirname(require.resolve(pkg + '/package.json')), 'umd', pkg + '.production.min.js') })
    }
    await page.addScriptTag({ path: client })
    await page.evaluate(() => {
      ReactLib = window.React
      document.head.appendChild(document.createElement('style')).textContent = READER_CSS
      window.ReactDOM.createRoot(document.getElementById('mount')).render(
        ReactLib.createElement(ReaderApp, { onReady: ref => { window.reader = ref } }),
      )
    })
    await page.waitForFunction(() => window.reader?.current)
    await page.evaluate(() => window.reader.current.setRoot('workspace-a'))
    await page.locator('.mr-float-btn').waitFor()
  }
  async function expectOffset(id, offset) {
    await page.waitForFunction(({ id, offset }) => {
      const scroller = document.querySelector('.mr-scroll')
      const heading = scroller?.querySelector('#' + id)
      return heading && Math.abs(scroller.getBoundingClientRect().top - heading.getBoundingClientRect().top - offset) < 2
    }, { id, offset }, { timeout: 5000 })
  }
  async function open(path, fragment) {
    await page.evaluate(([p, f]) => window.reader.current.openFile(p, f), [path, fragment])
    await page.locator('.mr-scroll').waitFor()
  }
  await mount()
  await open('notes.md')
  await page.evaluate(() => {
    document.querySelector('#results').scrollIntoView()
    document.querySelector('.mr-scroll').scrollTop += 77
    window.reader.current.close()
  })
  content = original.replace('## Results', paragraphs + '## Results')
  await mount()
  await page.locator('.mr-float-btn').click()
  await expectOffset('results', 77)
  const scrollTop = () => page.locator('.mr-scroll').evaluate(el => el.scrollTop)
  const saved = await scrollTop()
  content = content.replace('## Results', '## Renamed')
  await page.evaluate(() => window.reader.current.reload())
  await page.locator('#renamed').waitFor()
  assert.equal(await scrollTop(), saved)
  await open('other.md')
  assert.equal(await scrollTop(), 0)
  await open('notes.md', 'end')
  await expectOffset('end', 0)
  await page.evaluate(() => window.reader.current.setRoot('workspace-b'))
  await page.locator('.mr-float-btn').waitFor()
  await open('notes.md')
  assert.equal(await scrollTop(), 0)
  console.log('PASS: recent file after remount, edited and missing headings, explicit fragment, file and workspace isolation.')
} finally {
  await browser.close()
}
