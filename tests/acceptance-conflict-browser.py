from pathlib import Path
import os
import json
from playwright.sync_api import sync_playwright

base=os.getenv('ASSET_TEST_BASE','http://127.0.0.1:3179')
root=Path(__file__).resolve().parents[1]
fixture = {
 "plan":{"property":{"sale":0,"purchase":0,"debt":0,"saleFee":0,"saleOther":0,"saleConsumed":0},
         "payments":[],"expenses":[],"scenarios":[{"name":"기본안","cash":[],"loan":None}],"notes":[]},
 "revision":0
}
network=True
denied=False
writes=0
module="""
export const auth={
  auth:{getUser:async()=>({data:{user:{id:sessionStorage.getItem('fixture-user')}}})},
  from(){
    let value, rev;
    return {
      select(){return this},
      update(next){value=next;return this},
      eq(key,val){if(key==='revision')rev=val;return this},
      async maybeSingle(){
        const r = await fetch('/test-store',{method:value?'POST':'GET',body:value?JSON.stringify({value,rev}):undefined});
        return r.json();
      }
    };
  }
};
"""
def api(route):
    global writes
    if denied: route.fulfill(json={'data':None}); return
    if not network:
        route.fulfill(json={"error":"offline"}); return
    if route.request.method=='GET':
        route.fulfill(json={"data":fixture}); return
    request=route.request.post_data_json
    if request['rev']!=fixture['revision']:
        route.fulfill(json={"data":None}); return
    writes+=1
    fixture.update(request['value'])
    route.fulfill(json={"data":{"revision":fixture['revision']}})

def nav(page,name):
    page.get_by_role('navigation').get_by_role('button',name=name,exact=True).click()

def check_width(page,width):
    assert page.locator('html').evaluate('(e)=>e.scrollWidth')==width, (width,page.locator('h1').all_inner_texts(),page.locator('html').evaluate('(e)=>e.scrollWidth'))


with sync_playwright() as p:
    b=p.chromium.launch(executable_path=os.getenv('CHROMIUM_EXECUTABLE','/usr/bin/chromium'),args=['--no-sandbox'])
    mobile=p.webkit.launch()
    def signed_user(name):
        c=mobile.new_context(**p.devices['iPhone 13']) if name=='member2' else b.new_context()
        c.add_init_script("sessionStorage.setItem('fixture-user'," + json.dumps(name) + ")")
        c.route('**/supabase-client.js',lambda r:r.fulfill(content_type='text/javascript',body=module))
        c.route('**/test-store',api)
        page=c.new_page()
        page.on('dialog',lambda d:d.accept())
        page.goto(base+'/assets.html')
        page.get_by_role('heading',name='종합 자금계획').wait_for()
        nav(page,'부동산')
        return page

    a,both=signed_user('member1'),signed_user('member2')
    a.get_by_label('매도 계약금액').fill('123456789')
    nav(a,'대시보드')
    a.get_by_text('저장 완료',exact=True).wait_for()
    assert fixture['plan']['property']['sale']==123456789 and writes==1
    both.get_by_label('매수 계약금액').fill('234567890')
    both.get_by_text('저장 완료',exact=True).wait_for()
    assert fixture['plan']['property']['sale']==123456789 and fixture['plan']['property']['purchase']==234567890
    nav(a,'부동산')
    a.get_by_label('매수 계약금액').fill('345678900')
    a.get_by_text('동시 수정 충돌 · 변경사항 보관 중').wait_for()
    assert fixture['plan']['property']['purchase']==234567890
    a.get_by_role('button',name='공유 저장값 사용').click()
    a.get_by_text('저장 완료',exact=True).wait_for()
    assert a.get_by_label('매수 계약금액').input_value()=='234,567,890'
    network=False
    a.get_by_label('매도 계약금액').fill('456789123')
    a.get_by_text('저장 실패 · 변경사항 보관 중').wait_for()
    assert a.get_by_label('매도 계약금액').input_value()=='456,789,123'
    assert a.evaluate("JSON.parse(sessionStorage.getItem('asset-live-unsaved-v2-member1')).plan.property.sale")==456789123
    network=True
    a.get_by_role('button',name='다시 시도').click()
    a.get_by_text('저장 완료',exact=True).wait_for()
    assert fixture['plan']['property']['sale']==456789123
    assert a.evaluate("sessionStorage.getItem('asset-live-unsaved-v2-member1')") is None
    a.goto(base+'/index.html')
    a.get_by_role('heading',name='월 납입액 비교').wait_for()
    a.get_by_role('heading',name='시나리오 비교표').wait_for()
    a.get_by_label('자금조달에 사용할 대출안').select_option('0')
    a.get_by_role('button',name='대출안 가져가기').click()
    a.get_by_role('button',name='가져온 대출안 적용').click()
    a.get_by_text('저장 완료',exact=True).wait_for()
    assert fixture['plan']['scenarios'][0]['loan']['bank']['amount']==500000000

    fixture['plan']['property']['sale']=987
    fixture['revision']+=1
    prior=json.dumps({'format':'household-asset-plan','version':1,'mode':'family','plan':fixture['plan']}).encode()
    a.locator('input[type=file]').set_input_files({'name':'fixture-backup.json','mimeType':'application/json','buffer':prior})
    a.get_by_text('다른 기기에서 먼저 저장했습니다. 새로고침 후 백업을 다시 선택하세요.').wait_for()
    a.goto(base+'/assets.html')
    a.get_by_role('heading',name='종합 자금계획').wait_for()
    a.locator('input[type=file]').set_input_files({'name':'fixture-backup.json','mimeType':'application/json','buffer':prior})
    a.get_by_text('공유 자산계획 복원 완료').wait_for()
    a.evaluate('(record) => sessionStorage.setItem("asset-live-unsaved-v2-member1",JSON.stringify({base:record,plan:record.plan}))',fixture)
    denied=True
    a.reload()
    a.get_by_text('이 계정에는 가족 자산 계획 접근 권한이 없습니다.').wait_for()
    assert a.evaluate("sessionStorage.getItem('asset-live-unsaved-v2-member1')") is None
    assert a.get_by_role('heading',name='종합 자금계획').count()==0
print('Two isolated browser sessions: save/load, merge, conflict, network recovery, restore CAS and revoked-access cache denial passed')
