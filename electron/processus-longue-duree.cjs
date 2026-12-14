'use strict';
// Le superviseur possède le Job Object ; fermeture, arrêt ou disparition du client
// ferment ce job et tuent aussi les enfants détachés. Aucun programme utilisateur
// ne démarre avant son rattachement au job (CREATE_SUSPENDED).
const SCRIPT = String.raw`$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$OutputEncoding = [System.Text.Encoding]::UTF8
try { $client = [Diagnostics.Process]::GetProcessById([int]$env:JACQUARD_CLIENT_PID); $null = $client.Handle } catch { exit 130 }
Add-Type -TypeDefinition @'
using System;
using System.Text;
using System.Runtime.InteropServices;
public static class JacquardJob {
  [StructLayout(LayoutKind.Sequential)] struct IO { public ulong a,b,c,d,e,f; }
  [StructLayout(LayoutKind.Sequential)] struct BASIC { public long a,b; public uint flags; public UIntPtr min,max; public uint active; public UIntPtr affinity; public uint priority,scheduling; }
  [StructLayout(LayoutKind.Sequential)] struct LIMITS { public BASIC basic; public IO io; public UIntPtr processMemory,jobMemory,peakProcessMemory,peakJobMemory; }
  [StructLayout(LayoutKind.Sequential)] public struct ACCOUNT { public long a,b,c,d; public uint faults,total,active,terminated; }
  [StructLayout(LayoutKind.Sequential, CharSet=CharSet.Unicode)] struct START { public uint cb; public string reserved,desktop,title; public uint x,y,xs,ys,xc,yc,fill,flags; public ushort show,cbReserved; public IntPtr reserved2,input,output,error; }
  [StructLayout(LayoutKind.Sequential)] struct INFO { public IntPtr process,thread; public uint pid,tid; }
  [DllImport("kernel32.dll", CharSet=CharSet.Unicode, SetLastError=true)] static extern IntPtr CreateJobObject(IntPtr sa,string name);
  [DllImport("kernel32.dll", SetLastError=true)] static extern bool SetInformationJobObject(IntPtr job,int type,ref LIMITS data,uint size);
  [DllImport("kernel32.dll", SetLastError=true)] static extern bool QueryInformationJobObject(IntPtr job,int type,out ACCOUNT data,uint size,IntPtr returned);
  [DllImport("kernel32.dll", CharSet=CharSet.Unicode, SetLastError=true)] static extern bool CreateProcess(string app,StringBuilder cmd,IntPtr psa,IntPtr tsa,bool inherit,uint flags,IntPtr env,string cwd,ref START si,out INFO pi);
  [DllImport("kernel32.dll", SetLastError=true)] static extern bool AssignProcessToJobObject(IntPtr job,IntPtr process);
  [DllImport("kernel32.dll")] static extern uint ResumeThread(IntPtr thread);
  [DllImport("kernel32.dll")] static extern bool TerminateProcess(IntPtr process,uint code);
  [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr handle);
  [DllImport("kernel32.dll")] static extern IntPtr GetStdHandle(int n);
  [DllImport("kernel32.dll")] static extern bool GetExitCodeProcess(IntPtr process,out uint code);
  [DllImport("kernel32.dll")] static extern uint WaitForSingleObject(IntPtr handle,uint ms);
  delegate bool CtrlHandler(uint type);
  static CtrlHandler ctrlHandler = delegate(uint type) { return type == 0 || type == 1; };
  [DllImport("kernel32.dll")] static extern bool SetConsoleCtrlHandler(CtrlHandler handler,bool add);
  public static void IgnoreCtrlC() { SetConsoleCtrlHandler(ctrlHandler,true); }
  static IntPtr job=IntPtr.Zero, process=IntPtr.Zero;
  static void Fail(string op) { throw new System.ComponentModel.Win32Exception(Marshal.GetLastWin32Error(),op); }
  public static void Start(string cmd,string cwd) {
    job=CreateJobObject(IntPtr.Zero,null); if(job==IntPtr.Zero) Fail("CreateJobObject");
    var limits=new LIMITS(); limits.basic.flags=0x2000; // KILL_ON_JOB_CLOSE
    if(!SetInformationJobObject(job,9,ref limits,(uint)Marshal.SizeOf(limits))) Fail("SetInformationJobObject");
    var si=new START(); si.cb=(uint)Marshal.SizeOf(si); si.flags=0x100;
    si.input=GetStdHandle(-10); si.output=GetStdHandle(-11); si.error=GetStdHandle(-12);
    INFO pi;
    if(!CreateProcess(null,new StringBuilder(cmd),IntPtr.Zero,IntPtr.Zero,true,0x08000004,IntPtr.Zero,cwd,ref si,out pi)) Fail("CreateProcess");
    process=pi.process;
    try { if(!AssignProcessToJobObject(job,pi.process)) { TerminateProcess(pi.process,130); Fail("AssignProcessToJobObject"); }
      if(ResumeThread(pi.thread)==0xffffffff) { TerminateProcess(pi.process,130); Fail("ResumeThread"); }
    } finally { CloseHandle(pi.thread); }
  }
  public static uint Active() { ACCOUNT a; if(!QueryInformationJobObject(job,1,out a,(uint)Marshal.SizeOf(typeof(ACCOUNT)),IntPtr.Zero)) Fail("QueryInformationJobObject"); return a.active; }
  public static int Code() { uint code; return WaitForSingleObject(process,0)==0 && GetExitCodeProcess(process,out code) ? unchecked((int)code) : 130; }
  public static void Close() { if(job!=IntPtr.Zero) { CloseHandle(job); job=IntPtr.Zero; } if(process!=IntPtr.Zero) { CloseHandle(process); process=IntPtr.Zero; } }
}
'@
try {
  if ($client.HasExited) { exit 130 }
  [JacquardJob]::Start($env:JACQUARD_JOB_COMMAND, (Get-Location).Path)
  while ([JacquardJob]::Active() -gt 0) {
    if ($client.HasExited) { exit 130 }
    Start-Sleep -Milliseconds 100
  }
  exit [JacquardJob]::Code()
} finally { [JacquardJob]::Close(); $client.Dispose() }
`;

// Encodage de la ligne Win32 (règles CommandLineToArgvW), sans shell intermédiaire.
function argument(v) { return '"' + String(v).replace(/(\\*)"/g, '$1$1\\"').replace(/(\\+)$/, '$1$1') + '"'; }
function superviser(prep) {
  return { exe: 'powershell.exe', args: ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', Buffer.from(SCRIPT, 'utf16le').toString('base64')],
    env: { ...prep.env, JACQUARD_CLIENT_PID: String(process.pid), JACQUARD_JOB_COMMAND: [prep.exe, ...prep.args].map(argument).join(' ') } };
}
// Dans un vrai ConPTY, l'enfant doit hériter de la console interactive. La
// suspension avant rattachement au Job reste identique ; seule NO_WINDOW tombe.
function superviserTerminal(prep) {
  const lance = superviser(prep);
  const script = SCRIPT.replace('0x08000004', '0x00000004').replace('[JacquardJob]::Start(', '[JacquardJob]::IgnoreCtrlC()\n  [JacquardJob]::Start(');
  lance.args[lance.args.length - 1] = Buffer.from(script, 'utf16le').toString('base64');
  return lance;
}
module.exports = { superviser, superviserTerminal };
