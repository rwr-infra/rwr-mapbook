---
nav_label: "Decal"
title: "Decal"
description: "地面貼花清單。"
icon: "lucide/box"
# ⚠️ 由 tools/docsgen.py 從 content/tables/decal.zh-hans.md 生成，請勿手改；要改請改 content/ 下的源文件。 （本頁由 zh-hans 版腳本轉換而來，不是另譯）
---

# Decal { #decal }
!!! quote "注意事項"
    註：模板版本為vao0822。預覽圖左側為斜向下視角，右側正對法線，也就是地編視角；判斷形狀請以水平線為參考，垂直線是點透視，可能讓物件看起來傾斜。

<p class="kicker">TABLES · 29 項</p>

<div class="ts-search">
  <div class="ts-search__box">
    <span class="ts-search__icon" aria-hidden="true"></span>
    <input class="ts-search__input" type="search" autocomplete="off" spellcheck="false" placeholder="搜索名稱或引用值…" aria-label="搜索清單">
    <kbd class="ts-search__kbd">Ctrl K</kbd>
  </div>
  <p class="ts-search__meta">共 29 項 · 可搜名稱與引用值</p>
</div>


*[模板]: 物件在 `template = …` 裡引用的名字，地編裡按這個名字找它


## 正常物件 <span class="ts-count">21 項</span> { #normal }

| 預覽 | 名稱 | 備註 |
| --- | --- | --- |
| ![](../../assets/img/051.png)<br>![](../../assets/img/052.png) | 停機坪<br>template = heliped |  |
| ![](../../assets/img/053.png)<br>![](../../assets/img/054.png) | 三葉草草坪<br>template = clover |  |
| ![](../../assets/img/055.png)<br>![](../../assets/img/056.png) | 人行道<br>template = pavement |  |
| ![](../../assets/img/057.png)<br>![](../../assets/img/058.png) | 人行道<br>template = pavement_tile1 | 正方形磚塊紋理 |
| ![](../../assets/img/059.png)<br>![](../../assets/img/060.png) | 屋頂<br>template = roof_tile1 | 長方形磚塊紋理 |
| ![](../../assets/img/061.png)<br>![](../../assets/img/062.png) | 檢修井井蓋<br>template = manhole |  |
| ![](../../assets/img/063.png)<br>![](../../assets/img/064.png) | 一號裂紋<br>template = cracks_1 |  |
| ![](../../assets/img/065.png)<br>![](../../assets/img/066.png) | 二號裂紋<br>template = cracks_2 |  |
| ![](../../assets/img/067.png)<br>![](../../assets/img/068.png) | 三號裂紋<br>template = cracks_3 |  |
| ![](../../assets/img/069.png)<br>![](../../assets/img/070.png) | 四號裂紋<br>template = cracks_4 |  |
| ![](../../assets/img/071.png)<br>![](../../assets/img/072.png) | 五號裂紋<br>template = cracks_5 |  |
| ![](../../assets/img/073.png)<br>![](../../assets/img/074.png) | 六號裂紋<br>template = cracks_6 |  |
| ![](../../assets/img/075.png)<br>![](../../assets/img/076.png) | 七號裂紋<br>template = cracks_7 |  |
| ![](../../assets/img/077.png)<br>![](../../assets/img/078.png) | 停車標線<br>template = parking_line |  |
| ![](../../assets/img/079.png)<br>![](../../assets/img/080.png) | 道路標線<br>template = roadline |  |
| ![](../../assets/img/081.png)<br>![](../../assets/img/082.png) | 停止標線<br>template = stop_line |  |
| ![](../../assets/img/083.png)<br>![](../../assets/img/084.png) | 二號停止標線<br>template = stop_line2 |  |
| ![](../../assets/img/085.png)<br>![](../../assets/img/086.png) | 燒焦地面<br>template = burned_ground |  |
| ![](../../assets/img/090.png)<br>![](../../assets/img/091.png) | 一號基礎樹蔭<br>template = tree_ground_base1 | 一個淡黑色圓 |
| ![](../../assets/img/096.png)<br>![](../../assets/img/097.png) | 一大片網球場<br>template = tennis_court |  |
| ![](../../assets/img/099.png)<br>![](../../assets/img/100.png) | 龜裂的地面<br>template = dry_terrain |  |

## 有問題的物件 <span class="ts-count">8 項</span> { #broken }

這幾件東西本身或者它的渲染有問題——名字和引用值能對上，但擺進地圖裡就是下面這個樣子，別當成正常效果去找。

| 預覽 | 名稱 | 備註 |
| --- | --- | --- |
| ![](../../assets/img/055.png)<br>![](../../assets/img/056.png) | 花<br>template = flower | 材質引用錯誤，引用成了人行道的 |
| ![](../../assets/img/087.png)<br>![](../../assets/img/088.png) | 燒焦地面面<br>template = burned_groundd | 渲染錯誤 |
| ![](../../assets/img/087.png)<br>![](../../assets/img/088.png) | 燒焦地面面2<br>template = burned_groundd2 | 渲染錯誤 |
| ![](../../assets/img/087.png)<br>![](../../assets/img/088.png) | 燒焦地面面3<br>template = burned_groundd3 | 渲染錯誤 |
| ![](../../assets/img/089.png) | 樹蔭<br>template = tree_grate | 渲染不完整 |
| ![](../../assets/img/092.png)<br>![](../../assets/img/093.png) | 二號基礎樹蔭<br>template = tree_ground_base2 | 渲染不完整 |
| ![](../../assets/img/094.png)<br>![](../../assets/img/095.png) | 三號基礎樹蔭<br>template = tree_ground_base3 | 渲染不完整 |
| ![](../../assets/img/087.png)<br>![](../../assets/img/088.png) | 神秘棕色方塊<br>template = ee_8 | 渲染錯誤<br>實際上是 KILROY WAS HERE 彩蛋圖標<br>在地圖文件內放了 ee_8 才會正常顯示<br>![](../../assets/img/098.png) |
