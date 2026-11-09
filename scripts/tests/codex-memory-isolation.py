#!/usr/bin/env python3
"""Real cgroup proof: one tool's OOM must leave the server and another tool alive."""

import errno
import json
import os
from pathlib import Path
import runpy
import shutil
import signal
import subprocess
import sys
import tempfile
import time
import uuid
from unittest import mock


def wait_for(predicate, message, timeout=15):
	deadline = time.monotonic() + timeout
	while time.monotonic() < deadline:
		if predicate():
			return
		time.sleep(0.05)
	raise AssertionError(message)


def fixture(directory):
	"""Keep two independent tool processes and their shared server observable."""
	children = []
	try:
		for name in ('healthy', 'hungry'):
			child = subprocess.Popen([sys.executable, __file__, '--child', name, str(directory)])
			children.append(child)
		(directory / 'server.json').write_text(json.dumps({
			'pid': os.getpid(), 'healthy': children[0].pid, 'hungry': children[1].pid,
		}))
		wait_for(lambda: (directory / 'allocate').exists(), 'allocation was never requested')
		children[1].wait(timeout=15)
		assert children[1].returncode == -signal.SIGKILL, children[1].returncode
		assert children[0].poll() is None, 'unrelated tool died'
		(directory / 'survived').write_text('server and healthy tool survived the worker OOM\n')
		wait_for(lambda: (directory / 'finish').exists(), 'test did not finish')
	finally:
		for child in children:
			if child.poll() is None:
				child.terminate()
			child.wait(timeout=5)


def child(name, directory):
	if name == 'hungry':
		wait_for(lambda: (directory / 'allocate').exists(), 'allocation was never requested')
		blocks = []
		while True:
			blocks.append(bytearray(8 * 1024 * 1024))
	else:
		# Aggregate-limit proof needs a second resident tool below its own limit.
		resident = bytearray(int(os.environ.get('DOTFILES_TEST_HEALTHY_BYTES', '0')))
		while True:
			time.sleep(1)


def launcher(directory):
	"""Model npm's persistent Node shim, which launches the native server as a child."""
	child = subprocess.Popen([sys.executable, __file__, '--fixture', str(directory),
		'app-server', '--remote-control'])
	return child.wait()


def verify_adoption_exit_race():
	"""An exiting tool must not turn a failed D-Bus handoff into a server-wide exit."""
	repo = Path(__file__).resolve().parents[2]
	api = runpy.run_path(str(repo / 'packages/process-compose/.local/bin/dotfiles-codex-supervisor'))
	child = subprocess.Popen([sys.executable, '-c', 'import time; time.sleep(60)'])
	try:
		birth = api['read_process'](child.pid)[1]
		failed_move = PermissionError(errno.EACCES, 'cross-boundary adoption requires systemd')
		failed_handoff = subprocess.CompletedProcess([], 1, stdout='', stderr='No such process')
		with mock.patch.object(Path, 'write_text', side_effect=failed_move):
			with mock.patch.object(subprocess, 'run', return_value=failed_handoff):
				try:
					api['move_process'](Path('/unused/test.service/server'), child.pid, birth)
				except RuntimeError:
					pass
				else:
					raise AssertionError('live-process migration failure was suppressed')
			def exit_during_handoff(*args, **kwargs):
				child.terminate()
				# The real app-server can reap asynchronously. Keep its exited tool
				# as a zombie so /proc still exists when the failed handoff returns.
				def is_zombie():
					return Path(f'/proc/{child.pid}/stat').read_text().rsplit(')', 1)[1].split()[0] == 'Z'
				wait_for(is_zombie, 'terminated tool did not exit')
				return failed_handoff
			with mock.patch.object(subprocess, 'run', side_effect=exit_during_handoff):
				api['move_process'](Path('/unused/test.service/server'), child.pid, birth)
	finally:
		if child.poll() is None:
			child.kill()
			child.wait(timeout=5)
	print('PASS (adoption race): exited tool is harmless; live migration errors remain fatal')


def verify_orphan_reaping():
	"""When a tool's leader process exits, any orphaned children must be reaped."""
	repo = Path(__file__).resolve().parents[2]
	supervisor = repo / 'packages/process-compose/.local/bin/dotfiles-codex-supervisor'
	runtime_root = Path(os.environ.get('DOTFILES_TEST_RUNTIME_ROOT', Path.home() / '.local/state/dotfiles-tests'))
	runtime_root.mkdir(parents=True, exist_ok=True)
	directory = Path(tempfile.mkdtemp(prefix='codex-orphan-', dir=runtime_root))
	unit = f'dotfiles-codex-orphan-test-{uuid.uuid4().hex}.service'
	env = dict(os.environ, XDG_RUNTIME_DIR=f'/run/user/{os.getuid()}',
		DBUS_SESSION_BUS_ADDRESS=f'unix:path=/run/user/{os.getuid()}/bus')
	# Fixture forks a tool child that spawns a background grandchild, then tool child exits.
	orphan_script = (
		'import subprocess, sys, time, os, json\n'
		'from pathlib import Path\n'
		'd = Path(sys.argv[1])\n'
		'gc = subprocess.Popen([sys.executable, "-c", "import time; time.sleep(60)"])\n'
		'(d / "grandchild.json").write_text(json.dumps({"pid": gc.pid}))\n'
		'time.sleep(0.5)\n'
		'sys.exit(0)\n'
	)
	(directory / 'tool.py').write_text(orphan_script)
	server_script = (
		'import subprocess, sys, time, json, os\n'
		'from pathlib import Path\n'
		'd = Path(sys.argv[1])\n'
		'tool = subprocess.Popen([sys.executable, str(d / "tool.py"), str(d)])\n'
		'(d / "tool.json").write_text(json.dumps({"pid": tool.pid}))\n'
		'tool.wait()\n'
		'time.sleep(3)\n'
		'(d / "done").touch()\n'
	)
	(directory / 'server.py').write_text(server_script)
	command = ['systemd-run', '--user', '--quiet', '--wait', '--collect', '--pipe',
		f'--unit={unit}', '-p', 'Delegate=memory pids', '-p', 'DelegateSubgroup=supervisor',
		'-p', 'OOMPolicy=continue',
		'/usr/bin/python3', str(supervisor), '--', sys.executable, str(directory / 'server.py'), str(directory)]
	runner = None
	try:
		runner = subprocess.Popen(command, env=env)
		wait_for(lambda: (directory / 'grandchild.json').exists(), 'grandchild never started')
		grandchild_pid = json.loads((directory / 'grandchild.json').read_text())['pid']
		wait_for(lambda: (directory / 'done').exists(), 'server fixture never finished')
		# The grandchild must have been killed by orphan reaping when tool.py exited.
		wait_for(lambda: not Path(f'/proc/{grandchild_pid}').exists(),
			f'orphaned grandchild {grandchild_pid} survived tool leader exit', timeout=5)
		runner.wait(timeout=5)
		print('PASS (orphan reaping): leaked background subprocess killed when tool leader exited')
	finally:
		if runner is not None and runner.poll() is None:
			runner.kill()
		subprocess.run(['systemctl', '--user', 'stop', unit], env=env, capture_output=True, text=True)
		shutil.rmtree(directory)


def run_case(adopt, aggregate=False, wrapped=False):
	repo = Path(__file__).resolve().parents[2]
	supervisor = repo / 'packages/process-compose/.local/bin/dotfiles-codex-supervisor'
	assert supervisor.is_file(), f'missing memory isolation supervisor: {supervisor}'
	runtime_root = Path(os.environ.get('DOTFILES_TEST_RUNTIME_ROOT', Path.home() / '.local/state/dotfiles-tests'))
	runtime_root.mkdir(parents=True, exist_ok=True)
	directory = Path(tempfile.mkdtemp(prefix='codex-isolation-', dir=runtime_root))
	unit = f'dotfiles-codex-isolation-test-{uuid.uuid4().hex}.service'
	env = dict(os.environ, XDG_RUNTIME_DIR=f'/run/user/{os.getuid()}',
		DBUS_SESSION_BUS_ADDRESS=f'unix:path=/run/user/{os.getuid()}/bus')
	fixture_command = [sys.executable, __file__, '--launcher' if wrapped else '--fixture', str(directory)]
	legacy = None
	if adopt:
		# Stand-in retains the exact remote-server markers checked during adoption.
		legacy = subprocess.Popen([*fixture_command, 'app-server', '--remote-control', '--managed-daemon'])
		api = runpy.run_path(str(supervisor))
		registry = directory / 'daemon.pid'
		identity = {'bootId': Path('/proc/sys/kernel/random/boot_id').read_text().strip(),
			'startTicks': api['read_process'](legacy.pid)[1]}
		registry.write_text(json.dumps({'pid': legacy.pid, 'processIdentity': identity}))
		assert api['discover_managed_server_pid'](registry) == legacy.pid
		identity['startTicks'] += 1
		registry.write_text(json.dumps({'pid': legacy.pid, 'processIdentity': identity}))
		assert api['discover_managed_server_pid'](registry) is None, 'stale registry reused a PID'
		server_arguments = ['--adopt', str(legacy.pid)]
	else:
		server_arguments = ['--', *fixture_command]
	worker_max = 96 * 1024 * 1024 if aggregate else 64 * 1024 * 1024
	aggregate_max = 96 * 1024 * 1024 if aggregate else 128 * 1024 * 1024
	command = ['systemd-run', '--user', '--quiet', '--wait', '--collect', '--pipe',
		f'--unit={unit}', '-p', 'Delegate=memory pids', '-p', 'DelegateSubgroup=supervisor',
		'-p', 'OOMPolicy=continue', '/usr/bin/env',
		f'DOTFILES_CODEX_WORKER_MEMORY_MAX={worker_max}',
		f'DOTFILES_CODEX_WORKERS_MEMORY_MAX={aggregate_max}',
		'DOTFILES_CODEX_WORKER_SWAP_MAX=0', 'DOTFILES_CODEX_WORKERS_SWAP_MAX=0',
		f'DOTFILES_TEST_HEALTHY_BYTES={24 * 1024 * 1024 if aggregate else 0}',
		'/usr/bin/python3', str(supervisor), *server_arguments]
	try:
		with (directory / 'service.log').open('w') as log:
			runner = subprocess.Popen(command, env=env, stdout=log, stderr=subprocess.STDOUT)
			wait_for(lambda: (directory / 'server.json').exists() or runner.poll() is not None,
				'service did not start')
			assert runner.poll() is None, (directory / 'service.log').read_text()
			processes = json.loads((directory / 'server.json').read_text())
			if legacy is not None:
				assert processes['pid'] == legacy.pid, 'adoption restarted the existing server'
			def cgroup(pid):
				return Path('/sys/fs/cgroup' + Path(f'/proc/{pid}/cgroup').read_text().strip().split('::')[1])
			wait_for(lambda: len({cgroup(pid) for pid in processes.values()}) == 3,
				'server and tools did not receive separate memory boundaries')
			hungry_group = cgroup(processes['hungry'])
			assert (hungry_group / 'memory.max').read_text().strip() == str(worker_max)
			# Production soft throttles previously stalled commands despite free RAM;
			# do not override them in fixtures and accidentally mask that behavior.
			for group in (hungry_group, hungry_group.parent, cgroup(processes['pid'])):
				assert (group / 'memory.high').read_text().strip() == 'max', 'soft memory throttling can hang tools'
			assert (hungry_group / 'memory.oom.group').read_text().strip() == '1'
			(directory / 'allocate').touch()
			wait_for(lambda: (directory / 'survived').exists(),
				'worker OOM killed the server or unrelated tool')
			(directory / 'finish').touch()
			# An adopted server has no waitable exit status; its exit requests restart.
			assert runner.wait(timeout=15) == (1 if adopt else 0), (directory / 'service.log').read_text()
		label = 'wrapped server' if wrapped else 'aggregate limit' if aggregate else 'live adoption' if adopt else 'new server'
		print(f'PASS ({label}): worker OOM; server and unrelated tool survived')
	except BaseException:
		log_path = directory / 'service.log'
		if log_path.exists():
			print(log_path.read_text(), file=sys.stderr)
		raise
	finally:
		result = subprocess.run(['systemctl', '--user', 'stop', unit], env=env, capture_output=True, text=True)
		if result.returncode and 'not loaded' not in result.stderr:
			print(result.stderr, file=sys.stderr)
		if legacy is not None:
			if legacy.poll() is None:
				legacy.terminate()
			legacy.wait(timeout=5)
		shutil.rmtree(directory)


if __name__ == '__main__':
	if len(sys.argv) > 1 and sys.argv[1] == '--fixture':
		fixture(Path(sys.argv[2]))
	elif len(sys.argv) > 1 and sys.argv[1] == '--child':
		child(sys.argv[2], Path(sys.argv[3]))
	elif len(sys.argv) > 1 and sys.argv[1] == '--launcher':
		sys.exit(launcher(Path(sys.argv[2])))
	else:
		verify_adoption_exit_race()
		verify_orphan_reaping()
		for adopt in (False, True):
			run_case(adopt)
		run_case(False, aggregate=True)
		run_case(False, wrapped=True)
