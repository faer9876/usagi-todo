<?php
/**
 * Public reverse proxy for Usagi Chat -> http://127.0.0.1:8787
 * Keeps Windows clients off the private LAN address.
 *
 * Multipart uploads cannot use php://input (empty after PHP parses $_FILES).
 * Rebuild those with CURLFile from $_POST/$_FILES.
 *
 * /events is Server-Sent Events — stream bytes through without buffering.
 */
$targetBase = 'http://127.0.0.1:8787';

$uri = isset($_SERVER['REQUEST_URI']) ? $_SERVER['REQUEST_URI'] : '/';
$prefix = '/usagi-chat';
$path = $uri;
if (strpos($path, $prefix) === 0) {
  $path = substr($path, strlen($prefix));
}
if ($path === '' || $path === false) {
  $path = '/';
}
if ($path[0] !== '/') {
  $path = '/' . $path;
}
if (strpos($path, '/proxy.php') === 0) {
  $path = substr($path, strlen('/proxy.php'));
  if ($path === '' || $path === false) $path = '/';
}

$qPos = strpos($path, '?');
$query = '';
if ($qPos !== false) {
  $query = substr($path, $qPos);
  $path = substr($path, 0, $qPos);
}
if ($path === '/proxy.php' || $path === '') {
  $path = '/';
}

$url = $targetBase . $path . $query;
$method = isset($_SERVER['REQUEST_METHOD']) ? $_SERVER['REQUEST_METHOD'] : 'GET';
$contentType = isset($_SERVER['CONTENT_TYPE']) ? $_SERVER['CONTENT_TYPE'] : '';
$isMultipart = (stripos($contentType, 'multipart/form-data') !== false);
$isEvents = ($path === '/events');

$headers = array();
$auth = '';
if (!empty($_SERVER['HTTP_AUTHORIZATION'])) {
  $auth = $_SERVER['HTTP_AUTHORIZATION'];
} elseif (!empty($_SERVER['REDIRECT_HTTP_AUTHORIZATION'])) {
  $auth = $_SERVER['REDIRECT_HTTP_AUTHORIZATION'];
} elseif (function_exists('apache_request_headers')) {
  $reqHeaders = apache_request_headers();
  if (isset($reqHeaders['Authorization'])) $auth = $reqHeaders['Authorization'];
  if (isset($reqHeaders['authorization'])) $auth = $reqHeaders['authorization'];
}
if ($auth) {
  $headers[] = 'Authorization: ' . $auth;
}
if ($isEvents) {
  $headers[] = 'Accept: text/event-stream';
} else {
  $headers[] = 'Accept: application/json, */*';
}
$headers[] = 'X-Forwarded-Proto: https';
$headers[] = 'X-Forwarded-Host: ybkim.anymate.co.kr';
$headers[] = 'X-Forwarded-Prefix: /usagi-chat';
$headers[] = 'X-Forwarded-For: ' . (isset($_SERVER['REMOTE_ADDR']) ? $_SERVER['REMOTE_ADDR'] : 'unknown');

$body = null;
$postFields = null;
if ($method !== 'GET' && $method !== 'HEAD') {
  if ($isMultipart) {
    $postFields = array();
    foreach ($_POST as $key => $value) {
      $postFields[$key] = $value;
    }
    foreach ($_FILES as $key => $file) {
      if (!isset($file['error'])) continue;
      if (is_array($file['error'])) {
        continue;
      }
      if ((int)$file['error'] !== UPLOAD_ERR_OK) continue;
      if (!is_uploaded_file($file['tmp_name'])) continue;
      $mime = isset($file['type']) && $file['type'] ? $file['type'] : 'application/octet-stream';
      $name = isset($file['name']) && $file['name'] ? $file['name'] : 'file';
      $postFields[$key] = new CURLFile($file['tmp_name'], $mime, $name);
    }
  } else {
    if ($contentType) {
      $headers[] = 'Content-Type: ' . $contentType;
    }
    $body = file_get_contents('php://input');
  }
}

if (!function_exists('curl_init')) {
  header('Content-Type: application/json; charset=utf-8');
  http_response_code(500);
  echo json_encode(array('error' => 'curl missing on proxy'));
  exit;
}

if ($isEvents) {
  @ini_set('output_buffering', 'off');
  @ini_set('zlib.output_compression', 0);
  @ini_set('implicit_flush', 1);
  while (ob_get_level() > 0) {
    @ob_end_flush();
  }
  @ob_implicit_flush(1);
  @set_time_limit(0);
  ignore_user_abort(true);

  header('Content-Type: text/event-stream; charset=utf-8');
  header('Cache-Control: no-cache, no-transform');
  header('Connection: keep-alive');
  header('X-Accel-Buffering: no');

  $ch = curl_init($url);
  curl_setopt($ch, CURLOPT_HTTPGET, true);
  curl_setopt($ch, CURLOPT_RETURNTRANSFER, false);
  curl_setopt($ch, CURLOPT_HEADER, false);
  curl_setopt($ch, CURLOPT_FOLLOWLOCATION, false);
  curl_setopt($ch, CURLOPT_TIMEOUT, 0);
  curl_setopt($ch, CURLOPT_HTTPHEADER, $headers);
  curl_setopt($ch, CURLOPT_WRITEFUNCTION, function ($ch, $chunk) {
    echo $chunk;
    if (function_exists('flush')) {
      flush();
    }
    return strlen($chunk);
  });
  $ok = curl_exec($ch);
  if ($ok === false) {
    echo "data: " . json_encode(array('event' => 'error', 'payload' => array('error' => 'chat upstream unavailable'))) . "\n\n";
    flush();
  }
  curl_close($ch);
  exit;
}

$ch = curl_init($url);
curl_setopt($ch, CURLOPT_CUSTOMREQUEST, $method);
curl_setopt($ch, CURLOPT_RETURNTRANSFER, true);
curl_setopt($ch, CURLOPT_HEADER, true);
curl_setopt($ch, CURLOPT_FOLLOWLOCATION, false);
curl_setopt($ch, CURLOPT_TIMEOUT, 120);
if ($headers) curl_setopt($ch, CURLOPT_HTTPHEADER, $headers);

if ($postFields !== null) {
  curl_setopt($ch, CURLOPT_POSTFIELDS, $postFields);
} elseif ($body !== null && $body !== false) {
  curl_setopt($ch, CURLOPT_POSTFIELDS, $body);
}

$raw = curl_exec($ch);
if ($raw === false) {
  header('Content-Type: application/json; charset=utf-8');
  http_response_code(502);
  echo json_encode(array('error' => 'chat upstream unavailable'));
  curl_close($ch);
  exit;
}

$status = curl_getinfo($ch, CURLINFO_HTTP_CODE);
$headerSize = curl_getinfo($ch, CURLINFO_HEADER_SIZE);
curl_close($ch);

$respHeaders = substr($raw, 0, $headerSize);
$respBody = substr($raw, $headerSize);

http_response_code($status);
foreach (explode("\r\n", $respHeaders) as $line) {
  if ($line === '' || stripos($line, 'HTTP/') === 0) continue;
  if (stripos($line, 'Transfer-Encoding:') === 0) continue;
  if (stripos($line, 'Connection:') === 0) continue;
  if (stripos($line, 'Content-Length:') === 0) continue;
  header($line, false);
}
echo $respBody;
