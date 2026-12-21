using System;
using System.Diagnostics;
using System.IO;
using System.Text;

public static class CapsuleBackground {
    public static Process Start(string file, string arguments, string directory, string log) {
        var info = new ProcessStartInfo(file, arguments) {
            WorkingDirectory = directory, UseShellExecute = false, CreateNoWindow = true,
            RedirectStandardOutput = true, RedirectStandardError = true
        };
        var child = new Process { StartInfo = info };
        child.OutputDataReceived += Logger(log + ".out.log");
        child.ErrorDataReceived += Logger(log + ".err.log");
        child.Start();
        child.BeginOutputReadLine();
        child.BeginErrorReadLine();
        return child;
    }

    static DataReceivedEventHandler Logger(string path) {
        File.WriteAllText(path, "", Encoding.UTF8);
        return (sender, line) => {
            if (line.Data == null) return;
            try { File.AppendAllText(path, line.Data + Environment.NewLine, Encoding.UTF8); }
            catch (IOException) { }
            catch (UnauthorizedAccessException) { }
        };
    }

    static int Main() {
        string root = AppDomain.CurrentDomain.BaseDirectory;
        string log = Path.Combine(root, "..", "startup");
        try {
            string shell = Path.Combine(Environment.SystemDirectory, @"WindowsPowerShell\v1.0\powershell.exe");
            string script = Path.Combine(root, "CodexCapsuleWatcher.ps1");
            using (var watcher = Start(shell, "-NoLogo -NoProfile -NonInteractive -ExecutionPolicy Bypass -File \"" + script + "\" -AutoEmbed", root, log)) {
                // The update worker can inherit output handles. An infinite wait also
                // waits for EOF, blocking the installer that needs this host to exit.
                while (!watcher.WaitForExit(1000)) { }
                return watcher.ExitCode;
            }
        } catch (Exception e) {
            try { File.AppendAllText(log + ".err.log", e.ToString()); } catch { }
            return 1;
        }
    }
}
