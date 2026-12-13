"""Exercise the packaged web build against a checkout using an isolated test home."""
import os
import sys
import tempfile
from pathlib import Path
from contextlib import ExitStack

# Never carry model credentials or a proxy into the fixture.
for key in list(os.environ):
    if key.upper().endswith(('_KEY','_SECRET','_TOKEN','_PROXY','_API')): os.environ.pop(key)
assert len(sys.argv) == 3
root=Path(sys.argv[1]).resolve()
sys.path.insert(0,str(root))
with ExitStack() as context:
    area=Path(context.enter_context(tempfile.TemporaryDirectory(prefix='mis-gui-')))
    os.environ['MISAKA_HOME']=str(area/'home')
    os.environ['HOME']=str(area)
    if os.name=='nt':os.environ['USERPROFILE']=str(area)
    os.chdir(root)
    if sys.argv[2]=='research':
        import pytest
        from contextlib import contextmanager
        from tests.serve.test_research_api import model
        context.enter_context(contextmanager(model.__wrapped__)(context.enter_context(pytest.MonkeyPatch.context()),area))
    from subprocess import Popen, PIPE
    with Popen([sys.executable,"-m","misaka","serve","--desktop","--ui-dir",str(Path(__file__).resolve().parents[1]/'apps/web/dist')], stdin=PIPE, stdout=PIPE, text=True) as proc:
        import json
        hello=json.loads(proc.stdout.readline())
        print(json.dumps({k:hello[k] for k in ('origin','pairCode')}),flush=True)
        sys.stdin.readline()
        proc.stdin.close()
        proc.wait(25)
