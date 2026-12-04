"""Check the weekly publisher GET retry policy without making a network request."""
from email.message import Message
from http.client import IncompleteRead
from io import BytesIO
from pathlib import Path
import socket
import ssl
import sys
import unittest
from unittest.mock import patch
from urllib.error import HTTPError, URLError

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import weekly_io

URL = "https://example.tw/data"


def http_error(code, retry_after=None):
    headers = Message()
    if retry_after is not None:
        headers["Retry-After"] = retry_after
    return HTTPError(URL, code, "fixture", headers, BytesIO())


def response(body, length=None):
    stream = BytesIO(body)
    stream.headers = {} if length is None else {"Content-Length": str(length)}
    return stream


class DownloadRetry(unittest.TestCase):
    def test_retry_after_and_truncated_body(self):
        for error, seconds in ((http_error(429, "2"), 2), (http_error(503), 1),
                               (URLError(socket.timeout()), 1), (response(b"partial", 8), 1)):
            with self.subTest(failure=str(error)), patch.object(weekly_io, "build_opener") as opener, \
                    patch.object(weekly_io.time, "sleep") as sleep:
                get = opener.return_value.open
                get.side_effect = [error, response(b"complete", 8)]
                self.assertEqual(weekly_io.download(URL, {"example.tw"}), b"complete")
                self.assertEqual(get.call_count, 2)
                sleep.assert_called_once_with(seconds)

    def test_stops_after_two_requests(self):
        with patch.object(weekly_io, "build_opener") as opener, patch.object(weekly_io.time, "sleep") as sleep:
            get = opener.return_value.open
            get.side_effect = [URLError(ConnectionResetError()), response(b"partial", 20)]
            with self.assertRaises(IncompleteRead):
                weekly_io.download(URL, {"example.tw"})
            self.assertEqual(get.call_count, 2)
            sleep.assert_called_once_with(1)

    def test_keeps_long_server_cooldowns_and_certificate_failures(self):
        for error in (http_error(503, "15"), http_error(429, "Mon, 01 Jan 2103 00:00:00 GMT"),
                      http_error(403), URLError(ssl.SSLCertVerificationError()), response(b"too big", 30)):
            with self.subTest(failure=str(error)), patch.object(weekly_io, "build_opener") as opener, \
                    patch.object(weekly_io.time, "sleep") as sleep:
                get = opener.return_value.open
                get.side_effect = [error]
                with self.assertRaises((OSError, ValueError)):
                    weekly_io.download(URL, {"example.tw"}, limit=20)
                self.assertEqual(get.call_count, 1)
                sleep.assert_not_called()


if __name__ == "__main__":
    unittest.main()
