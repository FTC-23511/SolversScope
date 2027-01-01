// Copyright (c) 2021-2026 Littleton Robotics & FTC Team 23511 Seattle Solvers
//
// Use of this source code is governed by an AGPL-3.0-or-later
// license that can be found in the LICENSE file
// at the root directory of this project.

package org.solversscope.sim.rt;

import com.sun.net.httpserver.*;
import java.io.*;
import java.net.*;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.Executors;
import org.json.JSONObject;

/** Answers the SDK's Limelight3A driver the way the camera's own web server does. */
final class LimelightServer {
    static volatile String results = "{}";
    private static volatile int pipeline = 0;
    private static boolean started = false;

    private LimelightServer() {}

    static synchronized void start() {
        if (started) return;
        started = true;
        try {
            HttpServer server = HttpServer.create(new InetSocketAddress(InetAddress.getByAddress(new byte[] {127, 0, 0, 1}), 5807), 0);
            server.setExecutor(Executors.newCachedThreadPool(r -> {
                Thread t = new Thread(r, "limelight");
                t.setDaemon(true);
                return t;
            }));
            server.createContext("/", LimelightServer::answer);
            server.start();
        } catch (IOException e) {
            Link.log(5, "Drive Sim", "The simulated Limelight couldn't start (port 5807 is in use): " + e.getMessage());
        }
    }

    private static void answer(HttpExchange x) throws IOException {
        x.getRequestBody().readAllBytes();
        String path = x.getRequestURI().getPath(), query = x.getRequestURI().getQuery();
        String body = "{}";
        if (path.equals("/results")) {
            body = results;
        } else if (path.equals("/status")) {
            body = new JSONObject().put("cid", 0).put("cpu", 20).put("fps", 25).put("name", "limelight").put("pipelineIndex", pipeline)
                    .put("pipelineType", "pipe_fiducial").put("temp", 45).toString();
        } else if (path.equals("/pipeline-switch") && query != null && query.startsWith("index=")) {
            pipeline = Integer.parseInt(query.substring(6));
            Link.send(new JSONObject().put("t", "pipeline").put("i", pipeline));
        } else if (path.equals("/update-robotorientation")) {
            body = "";
        }
        byte[] bytes = body.getBytes(StandardCharsets.UTF_8);
        x.getResponseHeaders().set("Content-Type", "application/json");
        x.sendResponseHeaders(200, bytes.length == 0 ? -1 : bytes.length);
        if (bytes.length > 0) x.getResponseBody().write(bytes);
        x.close();
    }
}
