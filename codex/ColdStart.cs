using System;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Text;

namespace CodexCapsule {
    public static class ColdStart {
        [StructLayout(LayoutKind.Sequential, Pack=4)]
        struct Instance { public int Pid; public long Created; }

        [DllImport("rstrtmgr.dll", CharSet=CharSet.Unicode)]
        static extern int RmStartSession(out uint handle, int flags, StringBuilder key);
        [DllImport("rstrtmgr.dll")]
        static extern int RmRegisterResources(uint handle, int files, IntPtr paths,
            int count, [In] Instance[] processes, int services, IntPtr names);
        [DllImport("rstrtmgr.dll")]
        static extern int RmShutdown(uint handle, uint flags, IntPtr callback);
        [DllImport("rstrtmgr.dll")]
        static extern int RmEndSession(uint handle);

        [StructLayout(LayoutKind.Sequential)]
        struct LastInput { public uint Size, Tick; }
        [DllImport("user32.dll")]
        static extern bool GetLastInputInfo(ref LastInput input);
        public static double IdleMilliseconds() {
            var input = new LastInput { Size = (uint)Marshal.SizeOf(typeof(LastInput)) };
            if (!GetLastInputInfo(ref input)) return -1;
            return unchecked((uint)Environment.TickCount - input.Tick);
        }

        // Register a single process identity, never a file or a process tree.
        public static int RequestExit(Process process) {
            var instance = new Instance { Pid=process.Id, Created=process.StartTime.ToFileTimeUtc() };
            uint handle;
            int status = RmStartSession(out handle,0,new StringBuilder(33));
            if (status != 0) return status;
            try {
                status = RmRegisterResources(handle,0,IntPtr.Zero,1,new [] {instance},0,IntPtr.Zero);
                if (status != 0) return status;
                return RmShutdown(handle,0,IntPtr.Zero);
            } finally { RmEndSession(handle); }
        }
    }
}
