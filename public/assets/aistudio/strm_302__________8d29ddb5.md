# CloudSub STRM / 302 播放失效 分析报告

- 生成时间：2026-12-01 17:25 (Asia/Shanghai)
- 环境：容器 media-cloudsub，代码版本 560a92a
- 性质：只读排查（未改动代码/数据）

---

## 一、现象
- Emby 里所有 strm 条目无法播放。
- strm 文件本身正常（4517 个都在：电影60/剧集190/动漫4256，内容=播放URL+签名，格式正确）。
- 实测请求 strm 里的播放URL：HTTP 502 Bad Gateway，响应体：
  {"ok":false,"error":"文件大小超出限制，请使用115电脑端下载"} 

---

## 二、根因
- 当前实现 resolve115DirectUrlReal（src/server/strm.ts:320）用【下载接口】取直链：
    GET https://webapi.115.com/files/download?pickcode=<pc>   (带 Cookie / 透传播放器UA / Referer)
- 115 对该【下载接口】的（大）文件一律返回 “文件大小超出限制，请使用115电脑端下载”。
- 已实测：换 3 种 UA（Emby播放器 / Chrome / 115电脑端115Browser）结果完全一致 → 不是 UA/网络/Emby 问题，是该下载接口本身的限制。
- 取不到 file_url → handleStrmPlay 返回 502 → Emby 播放全失败。

结论：应该走【在线播放接口】(m3u8)，不是【下载】接口。（用户判断正确）

---

## 三、正解与实测证据链（走播放接口）
| 步骤 | 接口/地址 | 实测结果 |
|---|---|---|
| 播放信息 | GET https://webapi.115.com/files/video?pickcode=<pc>（带 Cookie） | 200 state:true（3.2GB 大文件也给，无“大小超限”） |
| 播放地址 | 返回 video_url = https://115.com/api/video/m3u8/<pc>.m3u8 | 带 Cookie → 200 #EXTM3U |
| 二级清单 | https://cpats01.115.com/.../<sha1>_1920.m3u8?u=...&se=u,ua&s=...&ck= | 带 Cookie+115UA → 200（application/vnd.apple.mpegurl） |
| 直连 mp4 | 返回 origin_file_url = https://cdnfhnfile.115.com/...mp4 | 403 防盗链（带 Cookie/UA/Referer 仍 403，不可用） |

files/video 关键返回字段（例：3.2GB 西游记之大战天宫）：
- video_url = https://115.com/api/video/m3u8/d05tw59xv2fwzxl5j.m3u8
- definition_list = {"3000000":"1080P"}（4K 片源会给 7500000=4K）
- origin_file_url = https://cdnfhnfile.115.com/...（403，防盗链）
- file_size=3257656647, file_status=1, is_hdr/hdr_type 等齐全

master m3u8 内容样例：
~~~
#EXTM3U
#EXT-X-STREAM-INF:PROGRAM-ID=1,BANDWIDTH=3000000,RESOLUTION=1920x1080,NAME="UD"
https://cpats01.115.com/e27f65fc.../C705A1019D782C2F92F7254A634CBE8B2F94D3A8_1920.m3u8?u=100986871&se=u,ua&s=6291456&ck=
~~~

---

## 四、关键限制（决定改法）
- m3u8 分片地址带 se=u,ua：CDN 会校验【userid + User-Agent】必须与取链时一致；且需要 115 Cookie。
- 因此【不能直接 302 把 m3u8 甩给 Emby】：Emby 无 115 Cookie、UA 也对不上 → 403。
- 必须【服务端代理 HLS】：服务端带 Cookie + 固定 115 客户端 UA 去拉 m3u8 和 .ts 分片，再流式转发给 Emby。
- 即：strm 播放要走 proxy（HLS 代理）模式，302 对 115 这种“m3u8+防盗链+se=ua”基本行不通。

---

## 五、给开发(Gemini)的修复要点
1. resolve115DirectUrlReal 改调【播放接口】GET webapi.115.com/files/video?pickcode=<pc>，取 video_url（m3u8）；不要再调 files/download（大文件被限）。
2. /api/strm/play 改为【HLS 代理】：
   - 取 master m3u8 → 取 variant m3u8 → 解析其中 .ts 分片；
   - 把 m3u8 里所有分片 URL 改写成本服务代理地址（携带 pc+sign）；
   - 代理层带 Cookie + 固定 UA(115Browser/27.0.6.7) 拉 .ts，透传 Range / Content-Range / Content-Type / Accept-Ranges，流式返回。
3. UA 必须固定为 115 客户端 UA（不要透传 Emby/播放器的 UA，因为 se=ua 校验）。
4. origin_file_url 不要用（防盗链 403）。
5. 若坚持 302：需 115 提供免 Cookie 直链，目前拿不到，故不推荐。
6. 取不到可播地址时，返回明确错误（如“需走 HLS 代理/115 限制”），不要笼统 502。

---

## 六、涉及源码位置
- src/server/strm.ts:281-345 resolve115DirectUrlReal（当前用 files/download，需改为 files/video）
- src/server/strm.ts:320 GET webapi.115.com/files/download（错误接口）
- server.ts:1131 handleStrmPlay（502 逻辑 / 302 vs proxy 分支；proxy 分支已存在但只做单 url 转发，不含 HLS 分片代理）

---

## 七、复现/验证命令（NAS 上，带 Cookie）
~~~
# 播放接口（可用）：
curl 'https://webapi.115.com/files/video?pickcode=d05tw59xv2fwzxl5j' -H "Cookie: <115cookie>" -H 'User-Agent: ...115Browser/27.0.6.7'
# 下载接口（坏，返回 文件大小超出限制）：
curl 'https://webapi.115.com/files/download?pickcode=d05tw59xv2fwzxl5j' -H "Cookie: <115cookie>"
