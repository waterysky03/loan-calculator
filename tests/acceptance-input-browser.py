from playwright.sync_api import sync_playwright
import os

base=os.getenv('ASSET_TEST_BASE','http://127.0.0.1:3179')
fixture={'plan':{'property':{'sale':0,'purchase':0,'debt':0,'saleFee':0,'saleOther':0,'saleConsumed':0},
                 'payments':[],'expenses':[],'scenarios':[{'name':'기본안','cash':[],'loan':None}],'notes':[]},'revision':0}
module="""
export const auth={auth:{getUser:async()=>({data:{user:{id:'acceptance-fixture'}}})},from(){
  let value, rev;
  return {select(){return this},update(next){value=next;return this},
    eq(key,val){if(key==='revision')rev=val;return this},
    async maybeSingle(){const r=await fetch('/fixture',{method:value?'POST':'GET',body:value?JSON.stringify({value,rev}):undefined});return r.json();}
  };
}};
"""
def api(route):
    if route.request.method=='GET':
        route.fulfill(json={'data':fixture})
        return
    request=route.request.post_data_json
    if request['rev'] != fixture['revision']:
        route.fulfill(json={'data':None})
        return
    fixture.update(request['value'])
    route.fulfill(json={'data':{'revision':fixture['revision']}})

with sync_playwright() as p:
    desktop=p.chromium.launch(executable_path=os.getenv('CHROMIUM_EXECUTABLE','/usr/bin/chromium'),args=['--no-sandbox'])
    mobile=p.webkit.launch()
    contexts=[desktop.new_context(viewport={'width':1440,'height':950}),mobile.new_context(**p.devices['iPhone 13'])]
    pages=[]
    for context in contexts:
        context.route('**/supabase-client.js',lambda r:r.fulfill(content_type='text/javascript',body=module))
        context.route('**/fixture',api)
        page=context.new_page()
        page.on('dialog',lambda dialog:dialog.accept())
        page.goto(base+'/assets.html')
        page.get_by_role('heading',name='종합 자금계획').wait_for()
        pages.append(page)

    a,b=pages
    def nav(page,label):
        page.get_by_role('navigation').get_by_role('button',name=label,exact=True).click()
    def cash_total(page,expected):
        nav(page,'현금자산')
        card=page.locator('.asset-kpi').filter(has=page.get_by_role('heading',name='사용 예정자산',exact=True))
        actual=card.locator('.asset-amount').inner_text()
        assert actual==expected,(actual,expected)
        return actual

    nav(a,'현금자산')
    a.get_by_role('button',name='자산 추가').click()
    a.get_by_label('자산명',exact=True).fill('인수 테스트 계좌')
    a.get_by_label('현재 평가액',exact=True).fill('1500000')
    assert a.get_by_label('현재 평가액',exact=True).input_value()=='1,500,000'
    a.get_by_label('시나리오 사용금액',exact=True).fill('1500000')
    a.get_by_text('저장 완료',exact=True).wait_for()
    assert fixture['plan']['assets'][0]['value']==1500000
    b.reload()
    b.get_by_role('heading',name='종합 자금계획').wait_for()
    results=[cash_total(b,'1,500,000원')]

    b.get_by_label('현재 평가액',exact=True).fill('2250000')
    b.get_by_label('시나리오 사용금액',exact=True).fill('2250000')
    b.get_by_text('저장 완료',exact=True).wait_for()
    a.reload()
    a.get_by_role('heading',name='종합 자금계획').wait_for()
    results.append(cash_total(a,'2,250,000원'))
    a.get_by_role('button',name='상세 편집',exact=True).click()
    a.get_by_role('button',name='공통 자산 삭제',exact=True).click()
    a.get_by_text('저장 완료',exact=True).wait_for()
    b.reload()
    b.get_by_role('heading',name='종합 자금계획').wait_for()
    results.append(cash_total(b,'0원'))
    assert fixture['plan']['assets']==[]
    print({'testId':8,'actual':results,'expected':['1,500,000원','2,250,000원','0원']})
