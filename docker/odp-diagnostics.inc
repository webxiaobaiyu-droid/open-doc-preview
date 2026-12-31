# 挂载本文件才开放唯一的 POST 路由。仅转发 JSON 正文，关闭上游重试。
location = /_odp/diagnostics {
    # 限流、请求过大或上游故障时，不把客户端地址和请求信息写入错误日志。
    error_log /dev/null;
    if ($request_method != POST) { return 403; }
    if ($request_uri != "/_odp/diagnostics") { return 404; }
    if ($content_type !~* "^application/json(;[ ]*charset=utf-8)?$") { return 415; }
    if ($http_content_encoding != "") { return 415; }
    limit_req zone=odp_diagnostics burst=10 nodelay;
    limit_req_status 429;
    client_max_body_size 1k;
    client_body_timeout 5s;
    proxy_pass_request_headers off;
    proxy_set_header Content-Type application/json;
    proxy_connect_timeout 1s;
    proxy_read_timeout 3s;
    proxy_send_timeout 3s;
    proxy_next_upstream off;
    # 在请求到达时再通过 Docker 内置 DNS 解析接收服务，离线时仍可启动预览。
    resolver 127.0.0.11 valid=10s ipv6=off;
    resolver_timeout 1s;
    set $odp_receiver http://diagnostics:8090/_odp/diagnostics;
    proxy_pass $odp_receiver;
}
