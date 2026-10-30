# 提名投票素材

## 死亡幕布

`death-shroud.svg` 于 2026-10-30 重绘，参考官网死亡布幡的顶部悬挂与 V 形垂边轮廓。图标为单一蓝灰色（`#2d4054`）实心轮廓，没有顶部横杆、描边或布褶色块；保留加宽的布身，轻微柔化上角和 V 形垂边的尖角，裁去多余透明留白。布幡顶部略高于座位上缘，随座位尺寸缩放；前端添加轻微向下的深蓝投影，SVG 本身保持单一纯色。不含纯黑、渐变、纹理或外部图片。保留原有死亡座位灰化效果。`DeathShroud` 只在已显示的座位由存活变为死亡时，以顶部为固定轴播放 460ms 向下舒展动画，宽度和位置保持稳定；首次加载已死亡座位保持静止，减少动态效果偏好直接显示。此图为项目中新绘制的几何矢量，未复制官网幕布图片。

## 当前长短指针

按用户 2026-10-30 的最新要求，长短针重新使用官网原始 `clock-big.png` 与 `clock-small.png`，保持红色长针、蓝色短针。文件内容保持不变，前端 `NominationDisplay` 用 SVG RGB 颜色矩阵收敛饱和度、柔化高光并适度抬高暗部，融入深蓝圆桌；保留原图的明暗层次、轮廓、镂空及透明边缘，仅添加轻微深蓝柔影。调色矩阵不改变 alpha。此前的 `clock-long.svg`、`clock-short.svg` 和 `artifacts/clock-hands` 描摹稿保留为历史稿，不再用于当前投票显示。

长针原图为 67 × 832，短针为 120 × 832；均以画布横向中心、y=416 为旋转轴，按实际针尖位置分别等比缩放，短针可见长度为长针的 76%。前端将长针停在头像靠圆桌一侧的边缘内，进入深度为头像直径的 10%、上限 6px。投票结果保存提名者，旧快照按公开提名顺序回退；结算至白天结束均保留两针，下一次提名更新方向、入夜隐藏。结算保留累计顺时针角度；合并更新遗漏最后计票座位时也会顺时针落在被提名者。原有 650ms 动画及减少动态效果设置保留。

## 沿用的官网投票标记与原始指针

按用户要求复用 [染·钟楼谜团官方魔典](https://clocktower.gstonegames.com/grimoire/) 当前使用的素材，2026-10-30 获取。本地加载，不依赖运行时外站请求。

| 本地文件 | 原始素材 |
| --- | --- |
| clock-small.png | https://oss.gstonegames.com/data_file/clocktower/web/clock-small.png |
| clock-big.png | https://oss.gstonegames.com/data_file/clocktower/web/clock-big.png |
| vote-yes.svg | 官网 Font Awesome Free 5.15.3 `fas/hand-paper` 路径及红黑渐变、白色描边 |
| vote-no.svg | 官网 Font Awesome Free 5.15.3 `fas/times` 路径及蓝黑渐变、白色描边 |

两张 PNG 保持原始内容、尺寸和透明度；图片旋转中心均为原图高度的一半（416 / 832），可见针尖分别为短针 y=92、长针 y=4。

SVG 路径提取自官网公开资源 `https://clocktower.gstonegames.com/grimoire/js/chunk-vendors.8459c4e3.js`，颜色来自 `app.d63695fc.js`，描边来自 `app.66069601.css`。图形路径未改动，仅封装为独立 SVG、为描边留出 6 单位边距。Font Awesome Free 5.15.3 by @fontawesome，图标许可为 [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)，见 [Font Awesome 许可说明](https://fontawesome.com/license/free)。官网指针 PNG 未随下载提供许可声明，此记录不新增授权声明。
