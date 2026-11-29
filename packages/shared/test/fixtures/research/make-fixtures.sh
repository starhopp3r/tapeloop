#!/bin/sh
# Makes the research fixtures in docs/ from source/ (ADR 0014). Run from this directory with Docker.
# LibreOffice writes sixteen of the nineteen types; .pages, .key and .numbers come from Apple's
# apps (make-iwork.applescript, run by hand on a Mac with Pages, Keynote and Numbers).
set -e
docker build -q -t tapeloop-research-fixtures -f source/Dockerfile.generator source >/dev/null
docker run --rm -v "$PWD:/work" -w /work tapeloop-research-fixtures sh -ec '
  export HOME=/tmp
  mkdir -p out && cd out
  conv() { soffice --headless --norestore --convert-to "$1" --outdir . "$2" >/dev/null 2>&1; }
  convhtml() { soffice --headless --norestore --infilter="HTML (StarWriter)" --convert-to "odt:writer8" --outdir . "$1" >/dev/null 2>&1; }
  convhtml ../source/datasheet.html
  conv "pdf:writer_pdf_Export" datasheet.odt
  conv "doc:MS Word 97" datasheet.odt
  conv "docx:MS Word 2007 XML" datasheet.odt
  conv "docm:MS Word 2007 XML VBA" datasheet.odt
  conv "rtf:Rich Text Format" datasheet.odt
  cp ../docs/fixture.csv table.csv
  conv "ods:calc8" table.csv
  conv "xlsx:Calc MS Excel 2007 XML" table.csv
  conv "xls:MS Excel 97" table.csv
  conv "xlsm:Calc MS Excel 2007 VBA XML" table.csv
  conv "odp:impress8" ../source/slides.fodp
  conv "pptx:Impress MS PowerPoint 2007 XML" ../source/slides.fodp
  conv "ppt:MS PowerPoint 97" ../source/slides.fodp
  conv "pptm:Impress MS PowerPoint 2007 XML VBA" ../source/slides.fodp
  convhtml ../source/injection.html
  conv "pdf:writer_pdf_Export" injection.odt
  # A scanned page: the first page drawn as a picture, then put in a PDF with no text layer.
  conv "png" datasheet.odt
  mv datasheet.png scan.png
  conv "pdf:draw_pdf_Export" scan.png
  conv "pdf:writer_pdf_Export:{\"EncryptFile\":{\"type\":\"boolean\",\"value\":\"true\"},\"DocumentOpenPassword\":{\"type\":\"string\",\"value\":\"secret\"}}" datasheet.odt
  mv datasheet.pdf password.pdf
  conv "pdf:writer_pdf_Export" datasheet.odt
  python3 ../source/password.py
  # The macro fixture is written by LibreOffice itself; source/macro-fixture.py control checks it.
  (cd /work && python3 source/macro-fixture.py)
  ls -la
'
cd out
cp datasheet.pdf ../docs/fixture.pdf
for e in doc docx docm odt rtf; do cp "datasheet.$e" "../docs/fixture.$e"; done
for e in ods xlsx xls xlsm; do cp "table.$e" "../docs/fixture.$e"; done
for e in odp pptx ppt pptm; do cp "slides.$e" "../docs/fixture.$e"; done
cp scan.pdf ../docs/scanned.pdf
cp password.pdf ../docs/password.pdf
cp password.docx ../docs/password.docx
cp password.odt ../docs/password.odt
cp injection.pdf ../docs/injection.pdf
cd .. && rm -rf out
