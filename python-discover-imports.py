import ast
import json
import sys
import tokenize
from pathlib import Path
import importlib.util

entry = Path(sys.argv[1]).resolve()
root = entry.parent
modules = set()
visited = set()

def include(name):
    if not name or name == '__future__':
        return
    modules.add(name)
    parts = name.split('.')
    for i in range(1, len(parts) + 1):
        base = root.joinpath(*parts[:i])
        for path, package in ((base / '__init__.py', '.'.join(parts[:i])), (base.with_suffix('.py'), '.'.join(parts[:i-1]))):
            if path.is_file() and path.resolve().is_relative_to(root):
                scan(path, package)

def runtime_nodes(node):
    yield node
    if isinstance(node, ast.If):
        test = node.test
        if (isinstance(test, ast.Name) and test.id == 'TYPE_CHECKING') or (isinstance(test, ast.Attribute) and isinstance(test.value, ast.Name) and test.value.id == 'typing' and test.attr == 'TYPE_CHECKING'):
            for child in node.orelse:
                yield from runtime_nodes(child)
            return
    for child in ast.iter_child_nodes(node):
        yield from runtime_nodes(child)

def scan(path, package):
    path = path.resolve()
    if path in visited:
        return
    visited.add(path)
    with tokenize.open(path) as source:
        tree = ast.parse(source.read(), filename=str(path))
    for node in runtime_nodes(tree):
        if isinstance(node, ast.Import):
            for alias in node.names:
                include(alias.name)
        elif isinstance(node, ast.ImportFrom):
            name = node.module or ''
            if node.level:
                name = importlib.util.resolve_name('.' * node.level + name, package)
            include(name)
            for alias in node.names:
                if alias.name != '*' and name:
                    child = name + '.' + alias.name
                    base = root.joinpath(*child.split('.'))
                    if base.with_suffix('.py').is_file() or (base / '__init__.py').is_file():
                        include(child)

scan(entry, '')
print(json.dumps(sorted(modules)))
