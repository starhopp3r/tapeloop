# Makes docs/macro-onload.odt with LibreOffice's UNO API (ADR 0014): a text document whose OnLoad
# event runs a Basic macro that writes /tmp/macro-check/MACRO_RAN. With "control" as the first
# argument it instead loads the file with macros allowed and runs the macro bound to OnLoad, the
# positive control that proves the macro is real; TapeLoop's parser must never produce the file.
import subprocess, sys, time, uno
from com.sun.star.beans import PropertyValue
from com.sun.star.document.MacroExecMode import ALWAYS_EXECUTE_NO_WARN
def pv(n, v):
    p = PropertyValue(); p.Name = n; p.Value = v; return p
office = subprocess.Popen(["soffice", "--headless", "--norestore", "--accept=socket,host=127.0.0.1,port=2002;urp;"])
for _ in range(60):
    try:
        local = uno.getComponentContext()
        resolver = local.ServiceManager.createInstanceWithContext("com.sun.star.bridge.UnoUrlResolver", local)
        ctx = resolver.resolve("uno:socket,host=127.0.0.1,port=2002;urp;StarOffice.ComponentContext"); break
    except Exception: time.sleep(1)
desktop = ctx.ServiceManager.createInstanceWithContext("com.sun.star.frame.Desktop", ctx)
URL = "file:///work/docs/macro-onload.odt"
if len(sys.argv) > 1 and sys.argv[1] == "control":
    doc = desktop.loadComponentFromURL(URL, "_blank", 0, (pv("Hidden", True), pv("MacroExecutionMode", uno.Any("short", ALWAYS_EXECUTE_NO_WARN))))
    time.sleep(2)
    # Headless LibreOffice did not fire OnLoad here even with macros allowed (checked 2026-11-29),
    # so the control also calls the bound macro: the marker proves the macro is real and that a run
    # of it would be seen.
    doc.BasicLibraries.loadLibrary("Standard")
    doc.BasicLibraries.getByName("Standard").getByName("Module1")  # loads the module's source
    script = doc.Events.getByName("OnLoad")
    url = [p.Value for p in script if p.Name == "Script"][0]
    url = url.value if hasattr(url, "value") else url
    print("control: running", url)
    doc.getScriptProvider().getScript(url).invoke((), (), ())
else:
    doc = desktop.loadComponentFromURL("private:factory/swriter", "_blank", 0, (pv("Hidden", True),))
    doc.Text.setString("Macro fixture. Page marker: PAGE-01. If /tmp/macro-check/MACRO_RAN exists, the macro ran.")
    libs = doc.BasicLibraries
    lib = libs.getByName("Standard") if libs.hasByName("Standard") else libs.createLibrary("Standard")
    lib.insertByName("Module1", 'Sub Main\n  Dim n As Integer\n  n = FreeFile\n  Open "/tmp/macro-check/MACRO_RAN" For Output As #n\n  Print #n, "the macro ran"\n  Close #n\nEnd Sub\n')
    props = (pv("EventType", "Script"), pv("Script", "vnd.sun.star.script:Standard.Module1.Main?language=Basic&location=document"))
    uno.invoke(doc.Events, "replaceByName", ("OnLoad", uno.Any("[]com.sun.star.beans.PropertyValue", props)))
    doc.storeToURL(URL, (pv("FilterName", "writer8"),))
doc.close(True)
office.terminate()
