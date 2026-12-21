// DeskFit.cs - centered letterbox fitting helper.
// Target: C# 5 / .NET Framework 4.8, no namespace, System.Drawing only.
using System;
using System.Drawing;

public static class DeskFit
{
    // Returns the largest rectangle that fits "source" inside "area" with the
    // source aspect ratio preserved, centered in "area".
    // Returns Rectangle.Empty when source or area has a non-positive dimension.
    // The result never exceeds "area" and is at least 1x1 for valid input.
    public static Rectangle Fit(Size source, Size area)
    {
        if (source.Width <= 0 || source.Height <= 0)
        {
            return Rectangle.Empty;
        }

        if (area.Width <= 0 || area.Height <= 0)
        {
            return Rectangle.Empty;
        }

        // Doubles keep the math exact enough and impossible to overflow.
        double scaleX = (double)area.Width / (double)source.Width;
        double scaleY = (double)area.Height / (double)source.Height;
        double scale = scaleX < scaleY ? scaleX : scaleY;

        long w = (long)Math.Round((double)source.Width * scale, MidpointRounding.AwayFromZero);
        long h = (long)Math.Round((double)source.Height * scale, MidpointRounding.AwayFromZero);

        // Degenerate ratios collapse to one pixel; never return a zero-size box.
        if (w < 1L)
        {
            w = 1L;
        }

        if (h < 1L)
        {
            h = 1L;
        }

        if (w > (long)area.Width)
        {
            w = (long)area.Width;
        }

        if (h > (long)area.Height)
        {
            h = (long)area.Height;
        }

        int x = (int)(((long)area.Width - w) / 2L);
        int y = (int)(((long)area.Height - h) / 2L);

        return new Rectangle(x, y, (int)w, (int)h);
    }

    // Throws InvalidOperationException on the first failing case.
    public static void Test()
    {
        // Aspect ratio 1: 16:9 source into 4:3 area -> full width, letterbox bars.
        Check("16:9 into 4:3", Fit(new Size(1920, 1080), new Size(800, 600)), new Rectangle(0, 75, 800, 450));

        // Aspect ratio 2: 16:9 source into 21:9 area -> full height, pillarbox bars.
        Check("16:9 into 21:9", Fit(new Size(1600, 900), new Size(2100, 900)), new Rectangle(250, 0, 1600, 900));

        // Aspect ratio 3: 2:3 portrait into 1:1 area -> full height, centered.
        Check("2:3 into 1:1", Fit(new Size(400, 800), new Size(400, 400)), new Rectangle(100, 0, 200, 400));

        // Aspect ratio 4: 1:1 source into 3:2 area -> full height, centered.
        Check("1:1 into 3:2", Fit(new Size(1000, 1000), new Size(300, 200)), new Rectangle(50, 0, 200, 200));

        // Matching aspect ratio fills the area exactly.
        Check("4:3 into 4:3", Fit(new Size(4000, 3000), new Size(1024, 768)), new Rectangle(0, 0, 1024, 768));

        // Tiny source, upscaled.
        Check("1x1 into 1000x1000", Fit(new Size(1, 1), new Size(1000, 1000)), new Rectangle(0, 0, 1000, 1000));

        // Tiny area, downscaled.
        Check("3x3 into 1000x500", Fit(new Size(3, 3), new Size(1000, 500)), new Rectangle(250, 0, 500, 500));
        Check("1000x1000 into 3x3", Fit(new Size(1000, 1000), new Size(3, 3)), new Rectangle(0, 0, 3, 3));

        // Invalid input -> Rectangle.Empty.
        Check("zero width source", Fit(new Size(0, 100), new Size(100, 100)), Rectangle.Empty);
        Check("zero height source", Fit(new Size(100, 0), new Size(100, 100)), Rectangle.Empty);
        Check("negative source", Fit(new Size(-5, 10), new Size(100, 100)), Rectangle.Empty);
        Check("zero width area", Fit(new Size(100, 100), new Size(0, 100)), Rectangle.Empty);
        Check("zero height area", Fit(new Size(100, 100), new Size(100, 0)), Rectangle.Empty);
        Check("negative area", Fit(new Size(100, 100), new Size(-1, 50)), Rectangle.Empty);
        Check("empty both", Fit(new Size(0, 0), new Size(0, 0)), Rectangle.Empty);

        // Overflow / extreme magnitudes: 32-bit products would wrap, doubles must not.
        Check("100000^2 into 100x100", Fit(new Size(100000, 100000), new Size(100, 100)), new Rectangle(0, 0, 100, 100));
        CheckInside("int.MaxValue source", Fit(new Size(int.MaxValue, int.MaxValue), new Size(100, 100)), new Size(100, 100));
        CheckInside("int.MaxValue area", Fit(new Size(1000, 1000), new Size(int.MaxValue, int.MaxValue)), new Size(int.MaxValue, int.MaxValue));
        CheckInside("int.MaxValue x 1 strip", Fit(new Size(int.MaxValue, 1), new Size(1000, 1000)), new Size(1000, 1000));
    }

    private static void Check(string name, Rectangle actual, Rectangle expected)
    {
        if (actual.X != expected.X || actual.Y != expected.Y ||
            actual.Width != expected.Width || actual.Height != expected.Height)
        {
            throw new InvalidOperationException(
                "DeskFit.Test failed [" + name + "]: expected " + Describe(expected) + " but got " + Describe(actual));
        }
    }

    // Verifies containment, edge contact and centering within 1 pixel.
    private static void CheckInside(string name, Rectangle r, Size area)
    {
        if (r.IsEmpty)
        {
            throw new InvalidOperationException("DeskFit.Test failed [" + name + "]: got an empty rectangle");
        }

        if ((long)r.X + (long)r.Width > (long)area.Width || (long)r.Y + (long)r.Height > (long)area.Height)
        {
            throw new InvalidOperationException(
                "DeskFit.Test failed [" + name + "]: " + Describe(r) + " overflows area " + area.Width + "x" + area.Height);
        }

        if (r.Width != area.Width && r.Height != area.Height)
        {
            throw new InvalidOperationException(
                "DeskFit.Test failed [" + name + "]: " + Describe(r) + " touches no area edge");
        }

        long left = r.X;
        long right = (long)area.Width - (long)r.X - (long)r.Width;
        long top = r.Y;
        long bottom = (long)area.Height - (long)r.Y - (long)r.Height;

        if (Math.Abs(left - right) > 1L || Math.Abs(top - bottom) > 1L)
        {
            throw new InvalidOperationException(
                "DeskFit.Test failed [" + name + "]: " + Describe(r) + " is not centered in " + area.Width + "x" + area.Height);
        }
    }

    private static string Describe(Rectangle r)
    {
        return "(" + r.X + "," + r.Y + " " + r.Width + "x" + r.Height + ")";
    }
}
