"""Bundle only source files for the private Site and bind it to the isolated test table."""
from pathlib import Path
from shutil import copyfile
import sys

root = Path(__file__).resolve().parents[1]
destination = Path(sys.argv[1])
destination.mkdir(parents=True,exist_ok=True)
for name in (
    'asset-model.js','asset-save.js','asset-demo.js','asset.css','engine.js',
    'money-input.js','supabase-client.js',
):
    copyfile(root / name, destination / name)

def replace_exact(source, old, new, count):
    assert source.count(old) == count, old
    return source.replace(old,new)

assets = (root/'assets.js').read_text()
assets = replace_exact(assets, ".from('household_asset_live_plan')", ".from('household_asset_test_plan')", 2)
assets = replace_exact(assets, "'asset-live-unsaved-v2-'", "'asset-test-unsaved-v2-'", 1)
assets = replace_exact(assets, "demo ? 'review' : 'family'", "demo ? 'review' : 'family-test'", 1)
assets = replace_exact(assets, 'href="./index.html"', 'href="./calculator.html"', 1)
(destination/'assets.js').write_text(assets)

backup = (root/'asset-backup.js').read_text()
backup = replace_exact(backup, "demo ? 'review' : 'family'", "demo ? 'review' : 'family-test'", 2)
(destination/'asset-backup.js').write_text(backup)

page = (root/'assets.html').read_text()
page = replace_exact(page, '우리집 자산관리', '우리집 자산관리 · 가족 테스트', 3)
page = replace_exact(page, '<p>가족 계정으로 로그인하세요.</p>', '<p>운영 계획과 분리된 테스트 공간입니다. 가족 계정으로 로그인하세요.</p>', 1)
(destination/'assets.html').write_text(page)
(destination/'index.html').write_text(page)
calculator = (root/'index.html').read_text()
(destination/'calculator.html').write_text(calculator)
