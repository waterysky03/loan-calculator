"""Exercise saved balances through the real browser UI with an isolated Auth/RPC fixture."""
import json
import os
from subprocess import check_output
from playwright.sync_api import expect, sync_playwright

base = os.getenv('ASSET_TEST_BASE', 'http://127.0.0.1:3184')
backend = {
    'plan': json.loads(check_output(['node', '--input-type=module', '-e',
        "import {previewPlan} from './asset-preview.js';const p=previewPlan();p.cashNeedsReview=true;p.cashConfirmedAt='';console.log(JSON.stringify(p))"])),
    'revision': 0,
}
auth_module = """
const key = 'cash-acceptance-login';
export const auth = {
  auth: {
    getUser: async () => ({data:{user:localStorage.getItem(key)?{id:'fixture'}:null}}),
    signInWithPassword: async () => {localStorage.setItem(key,'1');return {error:null};},
    signOut: async () => {localStorage.removeItem(key);return {error:null};}
  },
  from(){return {select(){return this},eq(){return this},async maybeSingle(){
    return {data:await (await fetch('/cash-fixture')).json()};
  }};},
  rpc: async (_, args) => ({data:await (await fetch('/cash-fixture',{method:'POST',body:JSON.stringify(args)})).json()})
};
"""
def handle(route):
    if route.request.method == 'GET':
        return route.fulfill(json=backend)
    payload = route.request.post_data_json
    assert payload['expected_revision'] == backend['revision']
    backend.update(plan=payload['submitted'],revision=backend['revision']+1)
    return route.fulfill(json=backend['revision'])

with sync_playwright() as p:
    use_webkit = os.getenv('ASSET_TEST_BROWSER') == 'webkit'
    browser = p.webkit.launch() if use_webkit else p.chromium.launch(executable_path='/usr/bin/chromium',args=['--no-sandbox'])
    context = browser.new_context(**(p.devices['iPhone 13'] if use_webkit else {'viewport':{'width':1440,'height':900}}))
    context.route('**/supabase-client.js',lambda route:route.fulfill(content_type='text/javascript',body=auth_module))
    context.route('**/cash-fixture',handle)
    page = context.new_page()
    errors = []
    page.on('pageerror',lambda error:errors.append(str(error)))
    page.goto(base+'/assets.html')

    def login():
        form=page.locator('#asset-login-form')
        form.locator('[name=email]').fill('fixture@example.invalid')
        form.locator('[name=password]').fill('fixture-login-only')
        form.get_by_role('button',name='로그인').click()
        expect(page.get_by_role('heading',name='대시보드',exact=True)).to_be_visible()

    def nav(name):
        page.locator('#asset-tabs').get_by_role('button',name=name,exact=True).click()
    def save():
        page.get_by_role('button',name='변경사항 저장').click()
        expect(page.locator('#asset-status')).to_have_text('저장 완료')
    def verify_metrics(expected_note):
        cards=page.locator('.asset-priority .asset-kpi').filter(has=page.locator('.asset-amount'))
        expect(cards).to_have_count(4)
        summary=page.locator('.asset-priority')
        assert ('잠정' in summary.inner_text()) == expected_note
        assert '잔액 확인 필요' not in summary.inner_text()

    login()
    verify_metrics(False)
    nav('현금자산')
    page.get_by_role('button',name='편집',exact=True).click()
    assert page.locator('#cash-confirm').count()==0
    page.get_by_label('현재 잔액',exact=True).fill('50000000')
    save()
    assert backend['plan']['assets'][0]['value']==50_000_000
    assert backend['plan']['assets'][0]['balanceEntered'] is True
    assert backend['plan']['cashNeedsReview'] is False
    nav('대시보드')
    verify_metrics(False)
    page.reload()
    verify_metrics(False)
    page.get_by_role('button',name='로그아웃').click()
    login()
    verify_metrics(False)

    nav('부동산')
    page.get_by_role('button',name='편집',exact=True).click()
    page.locator('[data-kind=expense][data-id=e1][name=paidTotal]').fill('1000000')
    save()
    nav('대시보드')
    verify_metrics(True)
    expect(page.get_by_text('저장된 잔액에 반영 여부를 확인할 입출금 · 취득 관련 세금')).to_be_visible()
    nav('입출금 일정')
    assert page.locator('.asset-notice').count()==0
    nav('현금자산')
    page.get_by_role('button',name='편집',exact=True).click()
    page.get_by_label('현재 잔액',exact=True).fill('0')
    save()
    nav('대시보드')
    verify_metrics(False)
    nav('현금자산')
    page.get_by_role('button',name='편집',exact=True).click()
    page.get_by_role('button',name='계좌 추가').click()
    save()
    nav('대시보드')
    verify_metrics(True)
    expect(page.get_by_text('잔액 미등록 계좌 · 새 계좌')).to_be_visible()
    assert not errors,errors
    browser.close()
print('Legacy state, balance save/menu/reload/login, named review, zero vs blank, and numeric estimates passed')
