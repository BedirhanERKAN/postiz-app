-- Finds or shows one tab of Google Chrome by its exact number, for foreground.mjs.
--   osascript foreground.applescript look|show <tab number> <exact address>
-- Reads the numbers of all tabs, but the address of this one tab only. Answers with one word.
-- It opens, closes, moves and reloads nothing, runs nothing in a page and presses no key.
on run argv
	set {action, wantedTab, wantedAddress} to argv
	if application id "com.google.Chrome" is not running then return "NOT_RUNNING"
	try
		with timeout of 110 seconds
			tell application id "com.google.Chrome"
				set hits to 0
				repeat with entry in (get id of windows)
					set windowNumber to contents of entry
					set tabNumbers to id of tabs of window id windowNumber
					repeat with n from 1 to count of tabNumbers
						if ((item n of tabNumbers) as text) is wantedTab then
							set hits to hits + 1
							set holder to windowNumber
							set place to n
						end if
					end repeat
				end repeat
				if hits is 0 then return "TAB_NOT_FOUND"
				if hits is not 1 then return "TAB_NOT_UNIQUE"
				if mode of window id holder is not "normal" then return "WINDOW_MODE"
				considering case
					if (URL of tab place of window id holder) is not wantedAddress then return "ADDRESS_DIFFERS"
				end considering
				if ((id of tab place of window id holder) as text) is not wantedTab then return "TAB_MOVED"
				if action is "look" then return "FOUND"
				if action is not "show" then return "UNKNOWN_ACTION"
				set active tab index of window id holder to place
				if ((id of active tab of window id holder) as text) is not wantedTab then return "TAB_MOVED"
				if minimized of window id holder then set minimized of window id holder to false
				set index of window id holder to 1
				activate
				if ((id of active tab of window id holder) as text) is not wantedTab then return "TAB_MOVED"
				return "SHOWN"
			end tell
		end timeout
	on error number code
		if code is -1743 then return "NOT_ALLOWED"
		return "FAILED"
	end try
end run
