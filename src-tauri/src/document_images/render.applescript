on run argv
    set src to item 1 of argv
    set dst to item 2 of argv
    set docName to item 3 of argv
    tell application "Microsoft PowerPoint"
        with timeout of 85 seconds
            if exists presentation docName then error "Tên tài liệu tạm đã được sử dụng."
            open POSIX file src
            set pres to presentation docName
            try
                set n to count of slides of pres
                save pres in (POSIX file dst) as save as PDF
            on error reason
                try
                    close pres saving no
                end try
                error reason
            end try
            close pres saving no
            return n
        end timeout
    end tell
end run
