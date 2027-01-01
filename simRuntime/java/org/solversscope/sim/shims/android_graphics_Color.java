// Copyright (c) 2021-2026 Littleton Robotics & FTC Team 23511 Seattle Solvers
//
// Use of this source code is governed by an AGPL-3.0-or-later
// license that can be found in the LICENSE file
// at the root directory of this project.

package org.solversscope.sim.shims;

public final class android_graphics_Color {
    public static int alpha(int c) { return c >>> 24; }
    public static int red(int c) { return (c >> 16) & 0xFF; }
    public static int green(int c) { return (c >> 8) & 0xFF; }
    public static int blue(int c) { return c & 0xFF; }
    public static int rgb(int r, int g, int b) { return 0xFF000000 | (r << 16) | (g << 8) | b; }
    public static int argb(int a, int r, int g, int b) { return (a << 24) | (r << 16) | (g << 8) | b; }
    public static int rgb(float r, float g, float b) { return rgb(Math.round(r * 255), Math.round(g * 255), Math.round(b * 255)); }
    public static int argb(float a, float r, float g, float b) {
        return argb(Math.round(a * 255), Math.round(r * 255), Math.round(g * 255), Math.round(b * 255));
    }
    public static int parseColor(String s) {
        long value = Long.parseLong(s.substring(1), 16);
        return (int) (s.length() == 7 ? value | 0xFF000000L : value);
    }
    public static void colorToHSV(int c, float[] hsv) { RGBToHSV(red(c), green(c), blue(c), hsv); }
    public static void RGBToHSV(int r, int g, int b, float[] hsv) {
        float[] out = java.awt.Color.RGBtoHSB(clamp(r), clamp(g), clamp(b), null);
        hsv[0] = out[0] * 360f;
        hsv[1] = out[1];
        hsv[2] = out[2];
    }
    public static int HSVToColor(float[] hsv) { return HSVToColor(255, hsv); }
    public static int HSVToColor(int alpha, float[] hsv) {
        return (alpha << 24) | (java.awt.Color.HSBtoRGB(hsv[0] / 360f, hsv[1], hsv[2]) & 0xFFFFFF);
    }
    private static int clamp(int v) { return Math.max(0, Math.min(255, v)); }
}
