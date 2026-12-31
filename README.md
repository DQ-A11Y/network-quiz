# NetLab 刷题台 · 计算机网络期末复习

将《计算机网络期末复习 225 题答案详解》的 225 道题，加上《计算机网络》练习题的 55 道题，共 280 题做成的静态刷题网站。

- 单项选择 130 题
- 多项选择 35 题
- 判断 60 题
- 填空 30 题
- 主观题 25 题
- 6 个知识域：PC1 网络基础、SW1 局域网与交换、R1 IP 与路由、SRV 应用与安全、LAB 设备配置、REVIEW 期末复习专项

## 特点

- eNSP 风格：网络拓扑 + CLI 控制台
- 首页提供“期末复习专项”入口，可一键刷完新增的 55 道练习题
- 点击拓扑设备可直接进入对应知识域
- 支持 CLI 命令：`help`、`topo`、`use`、`type`、`start`、`next`、`prev`、`answer`、`hint`、`progress`
- 每题带答案、详解和题目图片
- 错题本、收藏、答题卡、计时、正确率统计
- 进度保存在手机/电脑各自浏览器 localStorage
- 纯静态网站，无需服务器，GitHub Pages 可直接托管

## 手机访问

> 当前发布地址：<https://dq-a11y.github.io/network-quiz/>  
> 网络实验室：<https://dq-a11y.github.io/network-quiz/lab.html>  
> GitHub 仓库：<https://github.com/DQ-A11Y/network-quiz>

如果手机访问不了 github.io，可更换网络或开启代理。

## 网络实验室（简化 eNSP 风格）

[打开网络实验室](lab.html)

- 左侧设备面板：路由器、交换机、PC、服务器
- 拖拽或点击添加设备到画布
- 支持拖动设备、Auto/Copper/Serial 连线、删除设备或链路
- 端口数量：路由器 12 个 GE + 8 个 Serial，交换机 48 个 GE，PC/服务器 4 个以太网口
- 点击设备打开 CLI；支持 system-view、sysname、vlan、interface、ip address、undo shutdown、port link-type、port default vlan、ip route-static、display、ping 等命令
- 支持 `启动` / `停止` 设备、保存拓扑、加载拓扑、示例拓扑
- 不进行完整协议仿真，只做轻量拓扑与命令行练习

## CLI 用法

在页面底部 `NetLab>` 输入：

```text
help                         显示命令
topo                         查看拓扑设备
use pc|sw|r|srv|lab|review|all 切换知识域
type single|multi|judge|fill|subjective|all
start 20                     按当前筛选开始 20 题
start all                    开始当前筛选下全部题目
next / prev                  下一题 / 上一题
answer                       查看当前题答案
hint                         查看提示
progress                     查看进度
wrong / fav / home           打开错题本 / 收藏 / 首页
clear                        清屏
reset                        重置本机进度
```

## 目录

```text
docs/                   静态网站（GitHub Pages 发布目录）
├─ index.html
├─ style.css
├─ app.js
├─ data/questions.json
└─ assets/img/
.github/workflows/      GitHub Pages 自动部署
```

## 部署

推送到 `main` 分支后，GitHub Actions 自动部署到 Pages。
