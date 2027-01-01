# Copyright (c) 2021-2026 Littleton Robotics
#
# Use of this source code is governed by a BSD
# license that can be found in the LICENSE file
# at the root directory of this project.

import http.server
import mimetypes
import shutil
import socketserver
import os
import sys
import json
import urllib.parse
import gzip
import zipfile

from multipart import parse_options_header, MultipartParser

PORT = 5808
ROOT = os.path.abspath("static")
IS_SYSTEMCORE = hasattr(os, "uname") and os.uname().nodename == "robot"
EXTRA_ASSETS_PATH = "/home/systemcore/solversscope_assets" if IS_SYSTEMCORE else os.path.abspath("solversscope_assets")
BUNDLED_ASSETS_PATH = os.path.join(ROOT, "bundledAssets")
ALLOWED_LOG_SUFFIXES = [".wpilog", ".wpilogxz", ".rlog", ".log"]
ENABLE_FILESYSTEM_ACCESS = IS_SYSTEMCORE or "--enable-file-access" in sys.argv
WEBROOT = ""
MAX_UPLOAD_BYTES = 1024 * 1024 * 1024  # Far bigger than any robot or field model


def resolve_inside(root, relative):
    """Returns the path of a file inside a folder, or None if the request points anywhere else ("..", an absolute path)."""
    root = os.path.abspath(root)
    try:
        path = os.path.abspath(os.path.join(root, relative))
        inside = os.path.commonpath([root, path]) == root
    except ValueError:  # another drive on Windows, or a null character
        return None
    return path if inside and "\0" not in path else None


class Handler(http.server.SimpleHTTPRequestHandler):
    def _is_cross_site(self):
        """Whether another website sent this request (browsers always say which site a POST comes from)."""
        origin = self.headers.get("Origin")
        return origin is not None and urllib.parse.urlparse(origin).netloc != self.headers.get("Host", "")

    def _content_length(self):
        """Size of the request's body, or -1 if it isn't given."""
        length = self.headers.get("Content-Length", "")
        return int(length) if length.isascii() and length.isdigit() else -1

    def _send_response_with_compression(self, status_code, content_type, source_data):
        """Sends a response, compressing it with gzip if the client supports it."""
        use_gzip = "gzip" in self.headers.get("Accept-Encoding", "")

        if use_gzip:
            data = gzip.compress(source_data)
            content_length = len(data)
        else:
            data = source_data
            content_length = len(source_data)

        self.send_response(status_code)
        self.send_header("Content-type", content_type)
        self.send_header("Content-Length", str(content_length))
        if use_gzip:
            self.send_header("Content-Encoding", "gzip")
        self.end_headers()

        self.wfile.write(data)

    def do_GET(self):
        request = urllib.parse.urlparse(self.path)
        query = urllib.parse.parse_qs(request.query)

        # Don't serve directly since all assets are available under "/assets"
        if request.path.startswith(WEBROOT + "/bundledAssets"):
            self.send_error(404, f"File not found: {request.path}")

        # Serve list of asset files
        elif request.path == WEBROOT + "/assets" or request.path == WEBROOT + "/assets/":
            asset_file_list = {}
            for root in [BUNDLED_ASSETS_PATH, EXTRA_ASSETS_PATH]:
                for dirpath, _, filenames in os.walk(root):
                    for filename in filenames:
                        if not filename.startswith("."):
                            path = os.path.join(dirpath, filename)
                            contents = None
                            if filename == "config.json":
                                try:
                                    with open(path, "r") as f:
                                        contents = json.load(f)
                                except:
                                    pass
                            asset_file_list[os.path.relpath(path, root)] = contents
            json_string = json.dumps(asset_file_list, separators=(',', ':'))
            self._send_response_with_compression(200, "application/json", json_string.encode('utf-8'))

        # Serve asset files (bundled or extra)
        elif request.path.startswith(WEBROOT + "/assets"):
            asset_path = urllib.parse.unquote(request.path[len(WEBROOT + "/assets/"):])
            for root in [EXTRA_ASSETS_PATH, BUNDLED_ASSETS_PATH]:
                path = resolve_inside(root, asset_path)
                if path is not None and os.path.isfile(path):
                    try:
                        with open(path, 'rb') as f:
                            file_content = f.read()
                            mimetype, _ = mimetypes.guess_type(path)
                            if not mimetype:
                                mimetype = 'application/octet-stream'
                            self._send_response_with_compression(200, mimetype, file_content)
                    except Exception as e:
                        self.send_error(500, f"Error serving file: {e}")
                    return
            self.send_error(404, f"File not found: {request.path}")

        # Serve list of logs
        elif request.path == WEBROOT + "/logs" or request.path == WEBROOT + "/logs/":
            files = []
            if ENABLE_FILESYSTEM_ACCESS:
                if "folder" in query and len(query["folder"]) > 0:
                    folder_path = query["folder"][0]
                    if not os.path.exists(folder_path) or not os.path.isdir(folder_path):
                        self.send_error(404, "Requested folder does not exist")
                        return
                    for filename in [x for x in os.listdir(folder_path) if not x.startswith(".")]:
                        for suffix in ALLOWED_LOG_SUFFIXES:
                            if filename.endswith(suffix):
                                files.append({
                                    "name": filename,
                                    "size": os.path.getsize(os.path.join(folder_path, filename))
                                })
                                break
            json_string = json.dumps(files, separators=(',', ':'))
            self._send_response_with_compression(200, "application/json", json_string.encode("utf-8"))

        # Serve log file
        elif request.path.startswith(WEBROOT + "/logs"):
            if ENABLE_FILESYSTEM_ACCESS and "folder" in query and len(query["folder"]) > 0:
                filename = urllib.parse.unquote(request.path[len(WEBROOT + "/logs/"):])
                if any(filename.endswith(suffix) for suffix in ALLOWED_LOG_SUFFIXES):
                    full_path = resolve_inside(query["folder"][0], filename)
                    if full_path is not None and os.path.isfile(full_path):
                        try:
                            with open(full_path, 'rb') as f:
                                file_content = f.read()
                                self._send_response_with_compression(200, "application/octet-stream", file_content)
                        except Exception as e:
                            self.send_error(500, f"Error serving file: {e}")
                        return
            self.send_error(404, f"File not found: {request.path}")

        # Serve everything else
        else:
            filepath = self.translate_path(self.path.removeprefix(WEBROOT))
            if os.path.isdir(filepath):
                index_path = os.path.join(filepath, "index.html")
                if os.path.exists(index_path):
                    filepath = index_path
                else:
                    self.send_error(404, f"File not found: {self.path}")
                    return

            if os.path.exists(filepath) and os.path.isfile(filepath):
                try:
                    with open(filepath, "rb") as f:
                        file_content = f.read()
                        mimetype, _ = mimetypes.guess_type(filepath)
                        if not mimetype:
                            mimetype = "application/octet-stream"
                        self._send_response_with_compression(200, mimetype, file_content)
                except Exception as e:
                    self.send_error(500, f"Error serving file: {e}")
            else:
                self.send_error(404, f"File not found: {self.path}")

    def do_POST(self):
        request = urllib.parse.urlparse(self.path)
        if self._is_cross_site():
            self.send_error(403, "Requests from other websites are not allowed")
        elif not 0 <= self._content_length() <= MAX_UPLOAD_BYTES:
            self.send_error(413, "Upload is too big, or its size is missing")
        elif request.path.startswith(WEBROOT + "/uploadAsset") and ENABLE_FILESYSTEM_ACCESS:
            content_type, options = parse_options_header(self.headers.get("Content-Type", ""))

            if content_type == "multipart/form-data" and 'boundary' in options:
                stream = self.rfile
                boundary = options["boundary"]
                parser = MultipartParser(stream, boundary, content_length=self._content_length())

                for part in parser:
                    if part.filename:
                        # The name only: a path could write outside the assets folder
                        upload_name = os.path.basename(part.filename.replace("\\", "/"))
                        if upload_name.lower().endswith(".zip") and not upload_name.startswith("."):
                            asset_zip = f"{EXTRA_ASSETS_PATH}/{upload_name}"
                            part.save_as(asset_zip)
                            temp_path = EXTRA_ASSETS_PATH + "/AS_TEMP/"
                            asset_path = temp_path + upload_name[:-len(".zip")]  # remove .zip ending

                            with zipfile.ZipFile(asset_zip, "r") as zip_ref:
                                zip_ref.extractall(asset_path)
                                os.remove(asset_zip)

                            # recursively extract .zips
                            for dirpath, _, filenames in os.walk(asset_path):
                                for filename in filenames:
                                    if filename.lower().endswith(".zip"):
                                        with zipfile.ZipFile(f"{dirpath}/{filename}", "r") as zip_ref:
                                            filename_no_ext = filename[:-4]  # remove .zip (4 char)
                                            zip_ref.extractall(f"{dirpath}/{filename_no_ext}")
                                            os.remove(f"{dirpath}/{filename}")
                            # find config folders
                            for dirpath, _, filenames in os.walk(asset_path):
                                for filename in filenames:
                                    if filename == "config.json":
                                        # recursively copy the parent directory to extra assets, overwriting existing files
                                        dirname = os.path.basename(dirpath)
                                        shutil.copytree(dirpath, f"{EXTRA_ASSETS_PATH}/{dirname}", dirs_exist_ok=True)
                            shutil.rmtree(temp_path)

                            self.send_response(200)
                            self.end_headers()
                        else:
                            self.send_response(400, "Uploaded asset must be a zip")
                            self.end_headers()

                # Free up resources after use
                for part in parser.parts():
                    part.close()
        else:
            self.send_response(404)
            self.end_headers()


if __name__ == "__main__":
    # Create extra assets folder
    if not os.path.exists(EXTRA_ASSETS_PATH):
        os.mkdir(EXTRA_ASSETS_PATH)
        print(f"Created folder for extra assets: {EXTRA_ASSETS_PATH}")

    # Warn if filesystem access disabled
    if not ENABLE_FILESYSTEM_ACCESS:
        print("Log downloads and custom asset uploads are currently disabled. Pass \"--enable-file-access\" to override.\nWARNING: When enabled, SolversScope Lite provides unrestricted access to all log files on the host filesystem and upload access to the solversscope_assets folder.\n")

    # Start server
    os.chdir(ROOT)
    httpd = socketserver.ThreadingTCPServer(("", PORT), Handler, bind_and_activate=False)
    httpd.allow_reuse_address = True
    httpd.daemon_threads = True
    print(f"Serving SolversScope Lite on port {PORT}: http://localhost:{PORT}{WEBROOT}")
    try:
        httpd.server_bind()
        httpd.server_activate()
        httpd.serve_forever()
    except KeyboardInterrupt:
        httpd.shutdown()
        httpd.server_close()
        print("\nServer stopped")
