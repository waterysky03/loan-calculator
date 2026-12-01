from pathlib import Path
import json, os
from playwright.sync_api import expect, sync_playwright

base=os.getenv('ASSET_TEST_BASE','http://127.0.0.1:3179')
engine=os.getenv('ASSET_TEST_BROWSER','chromium')
with sync_playwright() as p:
    browser = p.webkit.launch() if engine=='webkit' else p.chromium.launch(executable_path=os.getenv('CHROMIUM_EXECUTABLE','/usr/bin/chromium'),args=['--no-sandbox'])
    configs = [p.devices['iPhone 13'],p.devices['iPhone SE']] if engine=='webkit' else [
        {'viewport':{'width':1440,'height':950}}, {'viewport':{'width':1024,'height':900}},
        {'viewport':{'width':320,'height':780},'is_mobile':True,'has_touch':True}]
    for config in configs:
        c=browser.new_context(**{**config,'accept_downloads':True})
        page=c.new_page()
        errors=[]
        page.on('pageerror',lambda err:errors.append(str(err)))
        page.on('dialog',lambda d:d.accept())
        page.goto(base+'/review-v3.html')
        page.get_by_text('보수적 잔금일 예상 잔액').wait_for()
        width=page.viewport_size['width']
        def nav(name):
            page.get_by_role('navigation').get_by_role('button',name=name,exact=True).click()
            assert page.locator('html').evaluate('(e) => e.scrollWidth')==width, (engine,width,name)
        nav('현금자산')
        field=page.get_by_label('현재 평가액',exact=True).first
        field.fill('1000000000000')
        assert field.input_value()=='1,000,000,000,000'
        available, needed, size=field.evaluate("""e=>{
          const c=getComputedStyle(e), m=document.createElement('canvas').getContext('2d');
          m.font=c.fontWeight+' '+c.fontSize+' '+c.fontFamily;
          return [e.clientWidth-parseFloat(c.paddingLeft)-parseFloat(c.paddingRight),m.measureText(e.value).width,parseFloat(c.fontSize)];
        }""")
        assert available>=needed, (engine,width,available,needed,size)
        if width<500: assert size>=16
        assert page.locator('html').evaluate('(e) => e.scrollWidth')==width
        nav('대출 계산기')
        loan=page.get_by_label('은행 대출금',exact=True)
        final=page.locator('.asset-kpi').filter(has_text='예상 최종 잔여자금')
        before=final.inner_text()
        loan.fill('310000000')
        assert loan.input_value()=='310,000,000'
        assert final.inner_text()!=before
        with page.expect_download() as download:
            page.get_by_role('button',name='전체 백업').click()
        payload=Path(download.value.path()).read_bytes()
        assert json.loads(payload)['mode']=='review'
        loan.fill('111000000')
        page.locator('input[type=file]').set_input_files({'name':'review-backup.json','mimeType':'application/json','buffer':payload})
        expect(loan).to_have_value('310,000,000')
        nav('지급 일정')
        row=page.locator('details[data-open^=flow-]').filter(has_text='중도금 · 신규 주택')
        row.locator('summary').click()
        row.get_by_role('button',name='지급 완료',exact=True).first.click()
        completed=page.locator('details[data-open^=flow-]').filter(has_text='중도금 · 신규 주택')
        completed.locator('summary').click()
        assert completed.get_by_role('heading',name='완료 내역').is_visible()
        nav('부동산')
        assert not errors,errors
        c.close()
    browser.close()
print(engine+' browser rendering, large money inputs, loan edit, JSON backup/restore, and quick payment passed')
