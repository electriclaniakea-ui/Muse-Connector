// LightMetrics.cs
// 轻量进程指标：CPU 占用（按处理器数量归一化）与私有内存增量。
// 目标：.NET Framework 4.8 / C# 5，无命名空间；内部无后台线程、无 UI、无定时器，
// 由调用方自行按秒调用 Sample()。

using System;
using System.Diagnostics;
using System.Globalization;

/// <summary>
/// 采样当前进程的 CPU 占用与私有内存（private bytes）变化。
/// CPU 百分比 = 本进程 CPU 时间增量 ÷ 实际耗时增量 ÷ 处理器数量 × 100，
/// 即相对整机全部逻辑处理器的占用比例；区间从上次 Sample() 起算（首次为构造时刻）。
/// 内存增量以构造时刻的私有字节数为基准。
/// </summary>
public sealed class LightMetrics : IDisposable
{
    private const double BytesPerMebibyte = 1048576.0;

    private readonly Process _process;
    private readonly int _processorCount;
    private readonly long _privateBytesAtConstruction;

    private Stopwatch _intervalWatch;
    private TimeSpan _cpuAtLastSample;
    private bool _disposed;

    /// <summary>记录构造时刻的 CPU 时间与私有内存基准，并启动计时。</summary>
    public LightMetrics()
    {
        _process = Process.GetCurrentProcess();
        _process.Refresh();

        _processorCount = Environment.ProcessorCount;
        if (_processorCount < 1)
        {
            _processorCount = 1;
        }

        _cpuAtLastSample = _process.TotalProcessorTime;
        _privateBytesAtConstruction = _process.PrivateMemorySize64;
        _intervalWatch = Stopwatch.StartNew();
    }

    /// <summary>
    /// 取一次采样，返回一行中文可读文本：区间 CPU 占用百分比与私有内存当前值/增量。
    /// 建议调用方每秒调用一次；本方法只做一次同步读取，不阻塞、不排队。
    /// </summary>
    public string Sample()
    {
        if (_disposed)
        {
            throw new ObjectDisposedException("LightMetrics");
        }

        _process.Refresh();

        TimeSpan cpuNow = _process.TotalProcessorTime;
        long privateNow = _process.PrivateMemorySize64;

        double elapsedSeconds = _intervalWatch.Elapsed.TotalSeconds;
        double cpuSeconds = (cpuNow - _cpuAtLastSample).TotalSeconds;

        _intervalWatch = Stopwatch.StartNew();
        _cpuAtLastSample = cpuNow;

        if (elapsedSeconds < 0.0)
        {
            elapsedSeconds = 0.0;
        }
        if (cpuSeconds < 0.0)
        {
            cpuSeconds = 0.0;
        }

        double cpuPercent = 0.0;
        if (elapsedSeconds > 0.0)
        {
            cpuPercent = cpuSeconds / elapsedSeconds / _processorCount * 100.0;
        }
        if (cpuPercent < 0.0)
        {
            cpuPercent = 0.0;
        }
        if (cpuPercent > 100.0)
        {
            cpuPercent = 100.0;
        }

        double privateMiB = privateNow / BytesPerMebibyte;
        double deltaMiB = (privateNow - _privateBytesAtConstruction) / BytesPerMebibyte;

        return string.Format(
            CultureInfo.InvariantCulture,
            "CPU {0:0.0}%（近 {1:0.00} 秒）｜私有内存 {2:0.0} MiB，较构造时 {3:+0.0;-0.0;0.0} MiB",
            cpuPercent,
            elapsedSeconds,
            privateMiB,
            deltaMiB);
    }

    /// <summary>释放内部 Process 句柄；可重复调用。</summary>
    public void Dispose()
    {
        if (_disposed)
        {
            return;
        }

        _disposed = true;

        if (_intervalWatch != null)
        {
            _intervalWatch.Stop();
        }

        _process.Dispose();
    }
}
