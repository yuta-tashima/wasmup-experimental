import sys
import importlib.metadata as metadata
from pip._vendor.packaging.requirements import Requirement

bad = []
for text in sys.argv[1:]:
    requirement = Requirement(text)
    if requirement.url or requirement.extras or requirement.marker:
        bad.append(text)
        continue
    try:
        if not requirement.specifier.contains(metadata.version(requirement.name), prereleases=True):
            bad.append(text)
    except metadata.PackageNotFoundError:
        bad.append(text)
if bad:
    sys.exit('Missing or unsupported requirements: ' + ', '.join(bad))