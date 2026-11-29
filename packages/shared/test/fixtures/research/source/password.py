# Saves a password-protected ODT and DOCX (password "secret") with LibreOffice's UNO API.
import subprocess, time, uno
from com.sun.star.beans import PropertyValue
def pv(n, v):
    p = PropertyValue(); p.Name = n; p.Value = v; return p
office = subprocess.Popen(["soffice", "--headless", "--norestore", "--accept=socket,host=127.0.0.1,port=2002;urp;"])
ctx = None
for _ in range(60):
    try:
        local = uno.getComponentContext()
        resolver = local.ServiceManager.createInstanceWithContext("com.sun.star.bridge.UnoUrlResolver", local)
        ctx = resolver.resolve("uno:socket,host=127.0.0.1,port=2002;urp;StarOffice.ComponentContext")
        break
    except Exception:
        time.sleep(1)
desktop = ctx.ServiceManager.createInstanceWithContext("com.sun.star.frame.Desktop", ctx)
doc = desktop.loadComponentFromURL("file:///work/out/datasheet.odt", "_blank", 0, (pv("Hidden", True),))
doc.storeToURL("file:///work/out/password.odt", (pv("FilterName", "writer8"), pv("Password", "secret")))
doc.storeToURL("file:///work/out/password.docx", (pv("FilterName", "MS Word 2007 XML"), pv("Password", "secret")))
doc.close(True)
office.terminate()
