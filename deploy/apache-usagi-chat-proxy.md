# Optional: Apache reverse proxy for /usagi-chat (WebSocket)

Currently realtime uses SSE via `proxy.php` (no Apache module reload needed).
To also enable native WebSocket upgrades later:

1. Uncomment in `/usr/local/apache2/conf/httpd.conf`:
   - `proxy_module`
   - `proxy_http_module`
   - `proxy_wstunnel_module`
2. Inside the `*:443` VirtualHost for `ybkim.anymate.co.kr`, add:

```
ProxyRequests Off
ProxyPreserveHost On
RequestHeader set X-Forwarded-Proto "https"
RequestHeader set X-Forwarded-Host "ybkim.anymate.co.kr"
RequestHeader set X-Forwarded-Prefix "/usagi-chat"

ProxyPass        /usagi-chat/ws  ws://127.0.0.1:8787/ws
ProxyPassReverse /usagi-chat/ws  ws://127.0.0.1:8787/ws
ProxyPass        /usagi-chat/    http://127.0.0.1:8787/
ProxyPassReverse /usagi-chat/    http://127.0.0.1:8787/
```

3. `apachectl configtest && apachectl graceful`

After that, clients can use WS; SSE remains as fallback.
