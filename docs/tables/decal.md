---
nav_label: "Decal"
title: "Decal"
description: "地面贴花清单。"
icon: "lucide/box"
# ⚠️ 由 tools/docsgen.py 从 content/tables/decal.zh-hans.md 生成，请勿手改；要改请改 content/ 下的源文件。
---

# Decal { #decal }
!!! quote "注意事项"
    注：模板版本为vao0822。预览图左侧为斜向下视角，右侧正对法线，也就是地编视角；判断形状请以水平线为参考，垂直线是点透视，可能让物件看起来倾斜。

<p class="kicker">TABLES · 29 项</p>

<div class="ts-search">
  <div class="ts-search__box">
    <span class="ts-search__icon" aria-hidden="true"></span>
    <input class="ts-search__input" type="search" autocomplete="off" spellcheck="false" placeholder="搜索名称或引用值…" aria-label="搜索清单">
    <kbd class="ts-search__kbd">Ctrl K</kbd>
  </div>
  <p class="ts-search__meta">共 29 项 · 可搜名称与引用值</p>
</div>


*[模板]: 物件在 `template = …` 里引用的名字，地编里按这个名字找它


## 正常物件 <span class="ts-count">21 项</span> { #normal }

| 预览 | 名称 | 备注 |
| --- | --- | --- |
| ![](../assets/img/051.png)<br>![](../assets/img/052.png) | 停机坪<br>template = heliped |  |
| ![](../assets/img/053.png)<br>![](../assets/img/054.png) | 三叶草草坪<br>template = clover |  |
| ![](../assets/img/055.png)<br>![](../assets/img/056.png) | 人行道<br>template = pavement |  |
| ![](../assets/img/057.png)<br>![](../assets/img/058.png) | 人行道<br>template = pavement_tile1 | 正方形砖块纹理 |
| ![](../assets/img/059.png)<br>![](../assets/img/060.png) | 屋顶<br>template = roof_tile1 | 长方形砖块纹理 |
| ![](../assets/img/061.png)<br>![](../assets/img/062.png) | 检修井井盖<br>template = manhole |  |
| ![](../assets/img/063.png)<br>![](../assets/img/064.png) | 一号裂纹<br>template = cracks_1 |  |
| ![](../assets/img/065.png)<br>![](../assets/img/066.png) | 二号裂纹<br>template = cracks_2 |  |
| ![](../assets/img/067.png)<br>![](../assets/img/068.png) | 三号裂纹<br>template = cracks_3 |  |
| ![](../assets/img/069.png)<br>![](../assets/img/070.png) | 四号裂纹<br>template = cracks_4 |  |
| ![](../assets/img/071.png)<br>![](../assets/img/072.png) | 五号裂纹<br>template = cracks_5 |  |
| ![](../assets/img/073.png)<br>![](../assets/img/074.png) | 六号裂纹<br>template = cracks_6 |  |
| ![](../assets/img/075.png)<br>![](../assets/img/076.png) | 七号裂纹<br>template = cracks_7 |  |
| ![](../assets/img/077.png)<br>![](../assets/img/078.png) | 停车标线<br>template = parking_line |  |
| ![](../assets/img/079.png)<br>![](../assets/img/080.png) | 道路标线<br>template = roadline |  |
| ![](../assets/img/081.png)<br>![](../assets/img/082.png) | 停止标线<br>template = stop_line |  |
| ![](../assets/img/083.png)<br>![](../assets/img/084.png) | 二号停止标线<br>template = stop_line2 |  |
| ![](../assets/img/085.png)<br>![](../assets/img/086.png) | 烧焦地面<br>template = burned_ground |  |
| ![](../assets/img/090.png)<br>![](../assets/img/091.png) | 一号基础树荫<br>template = tree_ground_base1 | 一个淡黑色圆 |
| ![](../assets/img/096.png)<br>![](../assets/img/097.png) | 一大片网球场<br>template = tennis_court |  |
| ![](../assets/img/099.png)<br>![](../assets/img/100.png) | 龟裂的地面<br>template = dry_terrain |  |

## 有问题的物件 <span class="ts-count">8 项</span> { #broken }

这几件东西本身或者它的渲染有问题——名字和引用值能对上，但摆进地图里就是下面这个样子，别当成正常效果去找。

| 预览 | 名称 | 备注 |
| --- | --- | --- |
| ![](../assets/img/055.png)<br>![](../assets/img/056.png) | 花<br>template = flower | 材质引用错误，引用成了人行道的 |
| ![](../assets/img/087.png)<br>![](../assets/img/088.png) | 烧焦地面面<br>template = burned_groundd | 渲染错误 |
| ![](../assets/img/087.png)<br>![](../assets/img/088.png) | 烧焦地面面2<br>template = burned_groundd2 | 渲染错误 |
| ![](../assets/img/087.png)<br>![](../assets/img/088.png) | 烧焦地面面3<br>template = burned_groundd3 | 渲染错误 |
| ![](../assets/img/089.png) | 树荫<br>template = tree_grate | 渲染不完整 |
| ![](../assets/img/092.png)<br>![](../assets/img/093.png) | 二号基础树荫<br>template = tree_ground_base2 | 渲染不完整 |
| ![](../assets/img/094.png)<br>![](../assets/img/095.png) | 三号基础树荫<br>template = tree_ground_base3 | 渲染不完整 |
| ![](../assets/img/087.png)<br>![](../assets/img/088.png) | 神秘棕色方块<br>template = ee_8 | 渲染错误<br>实际上是 KILROY WAS HERE 彩蛋图标<br>在地图文件内放了 ee_8 才会正常显示<br>![](../assets/img/098.png) |
