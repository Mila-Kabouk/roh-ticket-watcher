"""Install a per-user local checker; credentials stay on this Mac, never in Git."""
import argparse
import json
import os
from pathlib import Path
import plistlib
import shutil
import subprocess
import sys


def main():
    parser=argparse.ArgumentParser()
    parser.add_argument('--env-file',type=Path,required=True)
    parser.add_argument('--runtime',type=Path,default=Path.home()/'Library/Application Support/roh-ticket-watcher-browser')
    args=parser.parse_args()
    if sys.platform!='darwin': raise SystemExit('macOS only')
    from dotenv import dotenv_values
    values=dotenv_values(args.env_file)
    keys=('TELEGRAM_BOT_TOKEN','TELEGRAM_CHAT_ID')
    if not all(values.get(k) for k in keys): raise SystemExit('Both Telegram settings must be present')
    source=Path(__file__).resolve().parents[1]
    runtime=args.runtime.resolve()
    runtime.mkdir(parents=True,exist_ok=True,mode=0o700)
    os.chmod(runtime,0o700)
    shutil.copytree(source/'src',runtime/'src',dirs_exist_ok=True,ignore=shutil.ignore_patterns('__pycache__'))
    shutil.copyfile(source/'browser-watches.json',runtime/'browser-watches.json')
    env=runtime/'.env'
    fd=os.open(env,os.O_WRONLY|os.O_CREAT|os.O_TRUNC,0o600)
    with os.fdopen(fd,'w') as f:
        for key in keys: f.write(key+'='+json.dumps(values[key])+'\n')
    os.chmod(env,0o600)
    python=runtime/'.venv/bin/python'
    if not python.exists():
        subprocess.run([sys.executable,'-m','venv',str(runtime/'.venv')],check=True)
    subprocess.run([str(python),'-m','pip','install','--no-cache-dir','playwright==1.57.0','requests>=2.32,<3','filelock>=3.15,<4','python-dotenv>=1,<2'],check=True)
    (runtime/'data').mkdir(exist_ok=True)
    (runtime/'logs').mkdir(exist_ok=True)
    label='uk.co.kabouk.theatre-browser-watcher'
    plist=Path.home()/'Library/LaunchAgents'/f'{label}.plist'
    plist.parent.mkdir(exist_ok=True)
    settings={'Label':label,'ProgramArguments':[str(python),'-m','roh_ticket_watcher.browser_watch',
       '--config',str(runtime/'browser-watches.json'),'--state-file',str(runtime/'data/browser-state.json'),
       '--env-file',str(env),'--announce-startup'],
       'WorkingDirectory':str(runtime),'EnvironmentVariables':{'PYTHONPATH':str(runtime/'src'),'PATH':'/usr/bin:/bin:/usr/sbin:/sbin'},
       'StartInterval':900,'RunAtLoad':True,'LimitLoadToSessionType':'Aqua',
       'StandardOutPath':str(runtime/'logs/stdout.log'),'StandardErrorPath':str(runtime/'logs/watcher.log')}
    # Replace only this watcher's known label, leaving other jobs untouched.
    if plist.exists():
        old=plistlib.loads(plist.read_bytes())
        if old.get('Label')!=label: raise SystemExit('Unexpected existing LaunchAgent')
        subprocess.run(['launchctl','bootout',f'gui/{os.getuid()}/{label}'],capture_output=True)
    plist.write_bytes(plistlib.dumps(settings))
    os.chmod(plist,0o600)
    subprocess.run(['plutil','-lint',str(plist)],check=True)
    subprocess.run(['launchctl','bootstrap',f'gui/{os.getuid()}',str(plist)],check=True)
    print('Local watcher installed. Interval: 900 seconds. No credentials were printed.')

if __name__=='__main__': main()
