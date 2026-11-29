-- Makes docs/fixture.pages, docs/fixture.numbers and docs/fixture.key (ADR 0014). Run by hand on a
-- Mac with Pages, Numbers and Keynote: osascript source/make-iwork.applescript "$PWD/docs"
on run argv
	set outDir to item 1 of argv
	tell application "Pages"
		set d to make new document
		tell d to set body text to "TL-UART-1 overview" & return & "The maximum baud rate is 115200. Page marker: PAGE-01." & return & "The maximum clock is 66 MHz."
		save d in POSIX file (outDir & "/fixture.pages")
		close d saving no
	end tell
	tell application "Numbers"
		set d to make new document
		tell table 1 of sheet 1 of d
			set value of cell "A1" to "Baud"
			set value of cell "B1" to "CLKS_PER_BIT at 50 MHz"
			set value of cell "A2" to "9600"
			set value of cell "B2" to "5208"
			set value of cell "A3" to "115200"
			set value of cell "B3" to "434"
		end tell
		save d in POSIX file (outDir & "/fixture.numbers")
		close d saving no
	end tell
	tell application "Keynote"
		set d to make new document
		tell slide 1 of d
			set object text of default title item to "TL-UART-1 overview"
			set object text of default body item to "The maximum baud rate is 115200. Page marker: PAGE-01."
		end tell
		save d in POSIX file (outDir & "/fixture.key")
		close d saving no
	end tell
end run
