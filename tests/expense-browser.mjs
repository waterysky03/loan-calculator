// Run with PLAYWRIGHT_MODULE pointing to an installed playwright/index.mjs.
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {emptyPlan} from '../asset-model.js';
const {chromium} = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const root = new URL('../', import.meta.url);
const server = createServer(async (req,res) => {
  try {
    const path = new URL(req.url,'http://localhost').pathname.slice(1);
    if (path.includes('..')) throw Error('path');
    res.setHeader('Content-Type',path.endsWith('.js') ? 'text/javascript' : path.endsWith('.css') ? 'text/css' : 'text/html');
    res.end(await readFile(new URL(path,root)));
  } catch {res.writeHead(404).end();}
});
await new Promise(resolve => server.listen(0,'127.0.0.1',resolve));
const browser = await chromium.launch({channel:process.env.BROWSER_CHANNEL || 'chrome'});
try {
  for (const width of [1440,390]) {
    let stored = {plan:emptyPlan(),revision:0};
    const context = await browser.newContext({viewport:{width,height:900}});
    await context.route('**/supabase-client.js',r=>r.fulfill({contentType:'text/javascript',body:`
      export const auth={auth:{getUser:async()=>({data:{user:{id:'test'}}})},from(){
        let value,revision;return {select(){return this},update(v){value=v;return this},
        eq(k,v){if(k==='revision')revision=v;return this},async maybeSingle(){
        return (await fetch('/fixture',{method:value?'POST':'GET',body:value?JSON.stringify({value,revision}):undefined})).json()}}}};`}));
    await context.route('**/fixture',r=>{
      if(r.request().method()==='GET') return r.fulfill({json:{data:stored}});
      const {value,revision}=r.request().postDataJSON();
      assert.equal(revision,stored.revision);stored=structuredClone(value);
      return r.fulfill({json:{data:{revision:stored.revision}}});
    });
    const page=await context.newPage();
    const errors=[];page.on('pageerror',e=>errors.push(e.message));
    let accept=true;page.on('dialog',d=>accept?d.accept():d.dismiss());
    await page.goto(`http://127.0.0.1:${server.address().port}/assets.html`);
    const nav=()=>page.getByRole('navigation').getByRole('button',{name:'부동산',exact:true}).click();
    const saved=()=>page.getByText('저장 완료',{exact:true}).waitFor();
    await nav();
    await page.getByRole('button',{name:'거래 부대비용 추가',exact:true}).click();
    await page.getByLabel('품목',{exact:true}).fill('취득 비용');
    await page.getByLabel('최신 견적',{exact:true}).fill('1000000');
    await saved();
    assert.equal(stored.plan.expenses[0].forecast,1000000);
    assert.match(await page.locator('[data-live="trade-totals"]').innerText(),/1,000,000원/);
    // The new row is opened on addition; close and reopen using the named control.
    await page.getByRole('button',{name:'지급일·분할 지급',exact:true}).click();
    await page.getByRole('button',{name:'지급일·분할 지급',exact:true}).click();
    await page.getByRole('button',{name:'지급 건 추가',exact:true}).click();
    await saved();
    assert.equal(stored.plan.expenses[0].installments.length,1);
    accept=false;
    await page.getByRole('button',{name:'항목 삭제',exact:true}).click();
    assert.equal(await page.getByLabel('품목',{exact:true}).count(),1);
    accept=true;
    // An unrelated invalid field must survive an attempted row deletion.
    await page.getByLabel('매수 계약금액',{exact:true}).fill('');
    await page.getByRole('button',{name:'항목 삭제',exact:true}).click();
    assert.equal(await page.getByLabel('품목',{exact:true}).count(),1);
    assert.equal(await page.getByLabel('매수 계약금액',{exact:true}).inputValue(),'');
    await page.getByLabel('매수 계약금액',{exact:true}).fill('0');
    await page.getByLabel('품목',{exact:true}).fill('');
    await page.getByRole('button',{name:'항목 삭제',exact:true}).click();
    await saved();
    assert.equal(stored.plan.expenses.length,0);
    await page.reload();await nav();
    assert.equal(await page.getByRole('button',{name:'항목 삭제',exact:true}).count(),0);
    assert.doesNotMatch(await page.locator('[data-live="trade-totals"]').innerText(),/1,000,000/);
    assert.deepEqual(errors,[]);
    console.log(`PASS ${width}px: edit, totals, details, installments, cancel delete, invalid-row delete, save/reload`);
    await context.close();
  }
} finally {await browser.close();server.close();}
