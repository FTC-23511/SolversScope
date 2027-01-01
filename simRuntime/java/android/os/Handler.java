// Copyright (c) 2021-2026 Littleton Robotics & FTC Team 23511 Seattle Solvers
//
// Use of this source code is governed by an AGPL-3.0-or-later
// license that can be found in the LICENSE file
// at the root directory of this project.

package android.os;

import java.util.concurrent.*;

/** Runs posted work on one background thread, in order. */
public class Handler {
    public interface Callback { boolean handleMessage(Message message); }
    private static final ScheduledExecutorService MAIN = Executors.newSingleThreadScheduledExecutor(r -> {
        Thread t = new Thread(r, "main looper");
        t.setDaemon(true);
        return t;
    });
    private final java.util.Map<Runnable, Future<?>> posted = new ConcurrentHashMap<>();
    public Handler() {}
    public Handler(Looper looper) {}
    public Handler(Callback callback) {}
    public Handler(Looper looper, Callback callback) {}
    public void handleMessage(Message message) {}
    public final boolean post(Runnable r) { return postDelayed(r, 0); }
    public final boolean postAtFrontOfQueue(Runnable r) { return postDelayed(r, 0); }
    public final boolean postDelayed(Runnable r, long ms) {
        posted.put(r, MAIN.schedule(() -> { posted.remove(r); r.run(); }, ms, TimeUnit.MILLISECONDS));
        return true;
    }
    public final void removeCallbacks(Runnable r) {
        Future<?> f = posted.remove(r);
        if (f != null) f.cancel(false);
    }
    public final void removeCallbacksAndMessages(Object token) {
        for (Runnable r : posted.keySet()) removeCallbacks(r);
    }
}
