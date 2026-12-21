// SessionStats.cs
// 某个登录会话的只读概览：进程数、是否存在 explorer、私有内存合计。
// 目标：.NET Framework 4.8 / C# 5，无命名空间。
// 只读：仅枚举进程并读取属性，不结束、不挂起、不修改任何进程或会话。
// 输出不含进程名、用户名等标识信息；无后台线程、无 UI、可重复调用。

using System;
using System.Diagnostics;
using System.Globalization;

/// <summary>
/// 按会话号汇总进程情况，返回一行中文短文本，供巡检脚本直接输出。
/// 无法访问的进程（已退出、受保护、权限不足）逐个跳过，不影响其余统计。
/// </summary>
public static class SessionStats
{
    private const double BytesPerMebibyte = 1048576.0;
    private const string ShellProcessName = "explorer";

    /// <summary>
    /// 返回指定会话的概览，格式固定为单行：
    /// “会话 N：进程 M 个，explorer 有/无，私有内存约 X MiB”。
    /// 枚举整体失败时返回说明文本，不抛异常。
    /// </summary>
    public static string Summary(uint id)
    {
        if (id > (uint)int.MaxValue)
        {
            return string.Format(CultureInfo.InvariantCulture, "会话 {0}：会话号超出范围", id);
        }

        int sessionId = (int)id;

        Process[] processes;
        try
        {
            processes = Process.GetProcesses();
        }
        catch (Exception)
        {
            return string.Format(CultureInfo.InvariantCulture, "会话 {0}：无法枚举进程", id);
        }

        int processCount = 0;
        long privateBytes = 0L;
        bool explorerFound = false;

        try
        {
            foreach (Process process in processes)
            {
                if (process == null)
                {
                    continue;
                }

                int currentSession;
                try
                {
                    currentSession = process.SessionId;
                }
                catch (Exception)
                {
                    // 进程已退出或无权限查询会话号，跳过。
                    continue;
                }

                if (currentSession != sessionId)
                {
                    continue;
                }

                processCount++;

                if (!explorerFound)
                {
                    try
                    {
                        if (string.Equals(process.ProcessName, ShellProcessName, StringComparison.OrdinalIgnoreCase))
                        {
                            explorerFound = true;
                        }
                    }
                    catch (Exception)
                    {
                        // 进程名不可读时按“未确认”处理，继续检查其余进程。
                    }
                }

                try
                {
                    privateBytes += process.PrivateMemorySize64;
                }
                catch (Exception)
                {
                    // 私有内存不可读时该进程不计入内存合计，但仍计入进程数。
                }
            }
        }
        finally
        {
            foreach (Process process in processes)
            {
                if (process == null)
                {
                    continue;
                }

                try
                {
                    process.Dispose();
                }
                catch (Exception)
                {
                    // 释放句柄失败不掩盖统计结果。
                }
            }
        }

        double privateMiB = privateBytes / BytesPerMebibyte;

        return string.Format(
            CultureInfo.InvariantCulture,
            "会话 {0}：进程 {1} 个，explorer {2}，私有内存约 {3:0} MiB",
            id,
            processCount,
            explorerFound ? "有" : "无",
            privateMiB);
    }
}
