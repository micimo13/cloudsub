# 阿里→115 秒传工具（可用版）

来源：旧版 CloudSub(Gitea saltedfishjun/cloudsub) 的 fast115 + ali_download_url(客户端态) + ali_range_fetcher 整合。

## 为什么可用
- 二次校验(sign_check)要读源文件一小段：本工具用【客户端态 headers：x-canary: client=Android,app=adrive,version=v5.8.0】取阿里直链 → 实测拿到完整直链、Range 分片完整、115 二次校验返回 status=2（秒传成功）。
- 新版 TS 用 secp256k1 签名取直链 → 阿里返回空 url → 二次校验做不了 → 全部失败。
- 115 appversion 用 27.0.6.7（36.2.28 会回"请升级到最新版本"）。

## 实测
Toy.Story.4 (38GB) sha1=9C3C3182... → round1 status7 → 客户端态直链 url_len=2203 → Range 196265/196265 完整 → round2 **status=2 pickcode=d05kov0e8axtgxl5j**（秒传成功）。

## 使用
见 ali_to_115_rapid.py 文件头注释。依赖：Python3 标准库 + 同目录 p115cipher/（纯 Python，无需 pip）。
