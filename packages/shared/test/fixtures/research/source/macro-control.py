# Positive control for the macro fixture (ADR 0014): loads docs/macro-onload.odt through LibreOffice's
# UNO API with macros allowed. If the fixture is sound, its on-load macro writes
# /tmp/macro-check/MACRO_RAN. TapeLoop's parser must never produce that file.
import subprocess, time, uno
from com.sun.star.beans import PropertyValue
from com.sun.star.document.MacroExecMode import ALWAYS_EXECUTE_NO_WARN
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
doc = desktop.loadComponentFromURL("file:///work/docs/macro-onload.odt", "_blank", 0,
    (pv("Hidden", True), pv("MacroExecutionMode", uno.Any("short", ALWAYS_EXECUTE_NO_WARN))))
time.sleep(2)
doc.close(True)
office.terminate()
