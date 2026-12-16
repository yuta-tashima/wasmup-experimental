import json
import sys
import tomllib
import re
from pathlib import Path


def read_project(path):
    path = Path(path).resolve(strict=True)
    if path.name != 'pyproject.toml' or not path.is_file():
        raise ValueError('Expected pyproject.toml')
    with path.open('rb') as stream:
        data = tomllib.load(stream)
    project = data.get('project', {})
    config = data.get('tool', {}).get('wasmup', {})
    name = project.get('name')
    if not isinstance(name, str) or not re.fullmatch(r'[A-Za-z0-9](?:[A-Za-z0-9._-]*[A-Za-z0-9])?', name):
        raise ValueError('Invalid project name')
    dependencies = project.get('dependencies', [])
    if not isinstance(dependencies, list) or not all(isinstance(x, str) and x.strip() for x in dependencies):
        raise ValueError('Invalid project dependencies')
    entry = config.get('entry')
    if not isinstance(entry, str) or not entry or Path(entry).is_absolute() or Path(entry).drive:
        raise ValueError('tool.wasmup.entry must be a relative Python path')
    source = (path.parent / entry).resolve(strict=True)
    if not source.is_relative_to(path.parent) or source.suffix != '.py' or not source.is_file():
        raise ValueError('Entry must be a Python file inside the project')
    return {'name': name, 'entry': str(source), 'dependencies': dependencies, 'root': str(path.parent)}


if __name__ == '__main__':
    try:
        print(json.dumps(read_project(sys.argv[1])))
    except (ValueError, OSError, TypeError, AttributeError) as exc:
        sys.exit(str(exc))