import hashlib
import importlib.util
import io
from pathlib import Path
import stat
import tarfile
import tempfile
import unittest
import zipfile

spec=importlib.util.spec_from_file_location("installer",Path(__file__).with_name("install-tinygo.py"))
installer=importlib.util.module_from_spec(spec)
spec.loader.exec_module(installer)

class ArchiveTests(unittest.TestCase):
    def test_safe_paths(self):
        self.assertEqual(installer.safe_name("go/bin/go","go"),"go/bin/go")
        for name in ["../go", "go/../x","go/a:b","go/CON.txt","go/a\\b","go/a.","go//x","/go/x","other/x"]:
            with self.subTest(name=name),self.assertRaises(ValueError):
                installer.safe_name(name,"go")

    def test_zip(self):
        with tempfile.TemporaryDirectory() as tmp:
            root=Path(tmp)
            archive=root/"go.zip"
            with zipfile.ZipFile(archive,"w") as z:
                z.writestr("go/bin/go.exe",b"fixture")
            digest=hashlib.sha256(archive.read_bytes()).hexdigest()
            with self.assertRaisesRegex(ValueError,"hash"):
                installer.extract(archive,root/"bad","go","0"*64)
            self.assertFalse((root/"bad").exists())
            self.assertEqual(installer.extract(archive,root/"out","go",digest),1)
            self.assertEqual((root/"out/go/bin/go.exe").read_bytes(),b"fixture")
            with self.assertRaises(FileExistsError):
                installer.extract(archive,root/"out","go",digest)

    def test_tar(self):
        with tempfile.TemporaryDirectory() as tmp:
            root=Path(tmp)
            archive=root/"go.tar.gz"
            with tarfile.open(archive,"w:gz") as t:
                member=tarfile.TarInfo("go/bin/go");member.size=3;member.mode=0o755
                t.addfile(member,io.BytesIO(b"abc"))
            digest=hashlib.sha256(archive.read_bytes()).hexdigest()
            self.assertEqual(installer.extract(archive,root/"out","go",digest),1)
            self.assertEqual((root/"out/go/bin/go").read_bytes(),b"abc")

    def test_archive_rejects_links_traversal_case_and_file_parent(self):
        cases=[["go/../x"],["go/X","go/x"],["go/x","go/x/child"]]
        with tempfile.TemporaryDirectory() as tmp:
            root=Path(tmp)
            for i,names in enumerate(cases):
                archive=root/f"{i}.zip"
                with zipfile.ZipFile(archive,"w") as z:
                    for name in names:
                        z.writestr(name,b"x")
                with self.assertRaises(ValueError):
                    installer.extract(archive,root/f"out{i}","go",hashlib.sha256(archive.read_bytes()).hexdigest())
                self.assertFalse((root/f"out{i}").exists())
            archive=root/"link.tar.gz"
            with tarfile.open(archive,"w:gz") as t:
                link=tarfile.TarInfo("go/link");link.type=tarfile.SYMTYPE;link.linkname="../outside";t.addfile(link)
            with self.assertRaisesRegex(ValueError,"link"):
                installer.extract(archive,root/"outlink","go",hashlib.sha256(archive.read_bytes()).hexdigest())
            self.assertFalse((root/"outlink").exists())

if __name__=="__main__":
    unittest.main(verbosity=2)
