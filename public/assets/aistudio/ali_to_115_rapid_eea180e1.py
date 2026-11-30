#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
阿里云盘 → 115 网盘【秒传】工具（可用版）
本工具源码取自 <旧版 CloudSub / Gitea saltedfishjun/cloudsub> 的 drivers/p115.py::fast115
+ drivers/aliyun.py::ali_download_url + pipeline/transfer.py::ali_range_fetcher 的实现整合而来。

====================== 原理 ======================
115 的"秒传"= 只凭【文件真实 SHA1 + 文件大小】让 115 在服务端直接"秒级生成"文件，不上传内容。
前提：该 SHA1 的文件已在 115 的秒传库里（别人/你传过）。

115 v4.0 秒传流程：
  1) GET https://proapi.115.com/app/uploadinfo (带 115 Cookie) → user_id / userkey
  2) p115cipher.make_upload_payload 生成：
       - params.k_ec : 用时间戳生成的 ECDH 上传 token
       - data        : 表单字段 AES-CBC 加密后的密文
         sig  = SHA1(userkey + hex(SHA1(userid+fileid+target+"0")) + "000000")
         token= MD5(MD5_SALT + fileid+filesize+sign_key+sign_val+userid+t + hex(MD5(userid)) + appversion)
         字段: fileid=SHA1大写, filesize, filename, target="U_1_<目标目录cid>", sign_key/sign_val
  3) POST https://uplb.115.com/4.0/initupload.php?k_ec=...  (body=密文) → AES 加密的 JSON，解密后：
       status=2 → 秒传成功，返回 pickcode（115 内该文件下载码）
       status=1 → 115 秒传库无此 SHA1（需真实上传，秒传做不了）
       status=7 → 需"二次校验(sign_check)"：115 给出 [start-end] 字节范围，
                  要你从**源文件**取这段字节的 SHA1 作为 sign_val，连同 sign_key 再来一次 → 再判 2/1

====================== 为什么这版能用（关键）======================
二次校验要"从源文件取一小段字节"。源文件在阿里云盘，就要先拿阿里直链再 Range 取这段。
  ★ 本工具取阿里直链用【客户端态 headers】：x-canary: client=Android,app=adrive,version=v5.8.0
    —— 实测能拿到完整直链(2KB+)，Range 分片完整，二次校验 status=2 → 秒传成功。
  ✗ 新版 TS 用 secp256k1 device 签名(buildAliSignedHeaders)取直链，阿里返回 HTTP200 但 url 为空 → 二次校验做不了 → 秒传全失败。
（115 appversion 也必须用 27.0.6.7；用旧的 36.2.28 会回 status=4 "请升级到最新版本"。）

====================== 使用方式 ======================
依赖：仅 Python3 标准库 + 同目录 p115cipher/（纯 Python，无需 pip 安装）。

准备：
  - 115 Cookie：浏览器登录 115 → F12 → Network 任选 webapi.115.com 请求 → 复制整条 Cookie
  - 阿里 refresh_token：阿里云盘登录态里的 refresh_token（或直接给 access_token + drive_id）

命令（参数）：
  python3 ali_to_115_rapid.py \
    --ali-refresh-token "<阿里refresh_token>" \
    --ali-file-id "<阿里该文件 file_id>" \
    --sha1 <40位SHA1> --size <字节数> --name "文件名.mkv" \
    --cid 0 \            # 115 目标目录 cid（0=根目录；建议填实际归档目录 cid）
    --cookie "<115 Cookie>"

  也可用环境变量：P115_COOKIE / ALI_REFRESH_TOKEN / ALI_ACCESS_TOKEN / ALI_DRIVE_ID

  若已有 access_token：加 --ali-access-token "<at>" --ali-drive-id "<drive_id>" 可跳过刷新。

输出：JSON {"ok":true,"status":2,"pickcode":"...","msg":"秒传成功(二次校验)"}
  status=2 即成功，pickcode 为该文件在 115 的下载码（用它就能播放/生成 strm）。
  status=1 表示 115 秒传库没有该文件（协议正常，只是没命中，需要真实上传）。
"""
import os, sys, json, ssl, hashlib, urllib.request, urllib.parse
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from p115cipher import make_upload_payload, ecdh_aes_decrypt  # 同目录 p115cipher 包

APPVER = "27.0.6.7"  # 115 校验客户端版本：太老会回"请升级到最新版本"；27.0.6.7 实测可用
UA115 = ("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
         "(KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36 115Browser/27.0.6.7")
ALI_UA = ("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
          "(KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36")
CTX = ssl.create_default_context(); CTX.check_hostname = False; CTX.verify_mode = ssl.CERT_NONE


def _jpost(url, body, headers, timeout=30):
    req = urllib.request.Request(url, data=json.dumps(body).encode(), method="POST", headers=headers)
    return json.load(urllib.request.urlopen(req, timeout=timeout, context=CTX))


def ali_token(refresh_token=None, access_token=None, drive_id=None):
    if access_token:
        return access_token, drive_id
    d = _jpost("https://auth.aliyundrive.com/v2/account/token",
               {"grant_type": "refresh_token", "refresh_token": refresh_token},
               {"Content-Type": "application/json"})
    return d.get("access_token"), d.get("default_drive_id")


def ali_download_url(file_id, access_token, drive_id):
    """★客户端态 headers 取阿里直链（能拿大文件直链）；这是本工具可用的关键。"""
    if not drive_id:
        # 兜底：取默认 drive
        d = _jpost("https://api.aliyundrive.com/v2/user/get",
                   {}, {"Content-Type": "application/json", "Authorization": "Bearer " + access_token,
                        "User-Agent": ALI_UA, "x-canary": "client=Android,app=adrive,version=v5.8.0"})
        drive_id = d.get("default_drive_id") or d.get("resource_drive_id") or drive_id
    h = {"Content-Type": "application/json", "Authorization": "Bearer " + access_token,
         "User-Agent": ALI_UA, "x-canary": "client=Android,app=adrive,version=v5.8.0"}
    d = _jpost("https://api.aliyundrive.com/v2/file/get_download_url",
               {"drive_id": drive_id, "file_id": file_id}, h)
    return d.get("url") or None


def u115_uploadinfo(cookie):
    d = json.load(urllib.request.urlopen(urllib.request.Request(
        "https://proapi.115.com/app/uploadinfo",
        headers={"Cookie": cookie, "User-Agent": "Mozilla/5.0 115Browser/" + APPVER}), timeout=15))
    return d.get("user_id"), d.get("userkey")


def initupload(cookie, payload):
    p = make_upload_payload(payload)
    url = "https://uplb.115.com/4.0/initupload.php?" + urllib.parse.urlencode(p["params"])
    raw = urllib.request.urlopen(urllib.request.Request(
        url, data=p["data"], method="POST",
        headers={"Cookie": cookie, "User-Agent": UA115,
                 "Content-Type": "application/x-www-form-urlencoded"}), timeout=30).read()
    n = len(raw) - len(raw) % 16  # 截断到 16 的倍数再解密
    return json.loads(ecdh_aes_decrypt(raw[:n]).decode("utf-8", "ignore"))


def rapid_upload(cookie, sha1, name, size, cid, ali_file_id, ali_at, ali_drive):
    uid, ukey = u115_uploadinfo(cookie)
    if not uid:
        return {"ok": False, "msg": "取 115 uploadinfo 失败（Cookie 可能失效）"}
    payload = {"appid": "0", "appversion": APPVER, "userid": str(uid), "filename": name,
               "filesize": str(int(size)), "fileid": sha1.upper(), "target": "U_1_" + str(cid),
               "topupload": "true", "userkey": ukey, "sign_key": "", "sign_val": ""}
    j = initupload(cookie, payload); st = j.get("status")
    if st == 2:
        return {"ok": True, "status": 2, "pickcode": j.get("pickcode"), "msg": "秒传成功(无需校验)"}
    if st == 7:
        sc = j.get("sign_check"); sk = j.get("sign_key")
        u = ali_download_url(ali_file_id, ali_at, ali_drive)
        if not u:
            return {"ok": False, "status": 7, "msg": "阿里直链为空（客户端态取直链失败）"}
        a, b = [int(x) for x in str(sc).split("-")]
        r = urllib.request.urlopen(urllib.request.Request(
            u, headers={"Range": "bytes=%d-%d" % (a, b), "User-Agent": ALI_UA,
                        "Referer": "https://www.aliyundrive.com/"}), timeout=90).read()
        payload["sign_key"] = sk
        payload["sign_val"] = hashlib.sha1(r).hexdigest().upper()
        j2 = initupload(cookie, payload)
        if j2.get("status") == 2:
            return {"ok": True, "status": 2, "pickcode": j2.get("pickcode"), "msg": "秒传成功(二次校验)"}
        return {"ok": False, "status": j2.get("status"), "msg": j2.get("statusmsg")}
    return {"ok": False, "status": st, "msg": j.get("statusmsg")}


if __name__ == "__main__":
    import argparse
    ap = argparse.ArgumentParser(description="阿里→115 秒传工具（可用版）")
    ap.add_argument("--cookie", default=os.environ.get("P115_COOKIE", ""))
    ap.add_argument("--ali-refresh-token", default=os.environ.get("ALI_REFRESH_TOKEN", ""))
    ap.add_argument("--ali-access-token", default=os.environ.get("ALI_ACCESS_TOKEN", ""))
    ap.add_argument("--ali-drive-id", default=os.environ.get("ALI_DRIVE_ID", ""))
    ap.add_argument("--ali-file-id", required=True)
    ap.add_argument("--sha1", required=True)
    ap.add_argument("--size", required=True)
    ap.add_argument("--name", required=True)
    ap.add_argument("--cid", default="0")
    a = ap.parse_args()
    at, dd = ali_token(a.ali_refresh_token, a.ali_access_token, a.ali_drive_id)
    if not at:
        print(json.dumps({"ok": False, "msg": "阿里 token 获取失败"})); sys.exit(2)
    res = rapid_upload(a.cookie, a.sha1, a.name, a.size, a.cid, a.ali_file_id, at, dd)
    print(json.dumps(res, ensure_ascii=False))
