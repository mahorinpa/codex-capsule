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

    [ComImport, Guid("45BA127D-10A8-46EA-8AB7-56EA9078943C")]
    class ActivationManager {}
    [ComImport, Guid("2e941141-7f97-4756-ba1d-9decde894a3d"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IActivation {
        [PreserveSig] int ActivateApplication([MarshalAs(UnmanagedType.LPWStr)] string id,
            [MarshalAs(UnmanagedType.LPWStr)] string args, uint options, out uint pid);
    }
    public sealed class PackageLaunch : IDisposable {
        readonly IActivation manager;
        readonly string alias;
        public PackageLaunch() { manager=(IActivation)new ActivationManager(); }
        public PackageLaunch(string aliasPath) { alias=aliasPath; }
        public void Dispose() { if (manager!=null) Marshal.FinalReleaseComObject(manager); }
        [DllImport("kernel32.dll", CharSet=CharSet.Unicode, ExactSpelling=true)]
        static extern int GetPackageFullName(IntPtr process,ref uint length,StringBuilder name);
        [DllImport("kernel32.dll", CharSet=CharSet.Unicode, ExactSpelling=true)]
        static extern int GetApplicationUserModelId(IntPtr process,ref uint length,StringBuilder name);
        public static string Identity(Process process, bool app) {
            try {
                if (process.HasExited) return "Exited";
                uint length=512;
                var name=new StringBuilder((int)length);
                int code=app ? GetApplicationUserModelId(process.Handle,ref length,name) :
                    GetPackageFullName(process.Handle,ref length,name);
                if (process.HasExited) return "Exited";
                return code==0 ? name.ToString() : code==15700 ? "NoPackage(15700)" : "QueryError("+code+")";
            } catch (InvalidOperationException) { return "Exited"; }
              catch (System.ComponentModel.Win32Exception e) { return "QueryError("+e.NativeErrorCode+")"; }
        }
        public int Activate(string id,string args) {
            if (alias != null) {
                var info = new ProcessStartInfo(alias,args) { UseShellExecute=true };
                using (var child = Process.Start(info)) { return child.Id; }
            }
            uint pid;
            Marshal.ThrowExceptionForHR(manager.ActivateApplication(id,args,0,out pid));
            return checked((int)pid);
        }
    }
}
