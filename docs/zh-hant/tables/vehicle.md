---
nav_label: "Vehicle Scatter"
title: "Vehicle Scatter"
description: "載具清單。"
icon: "lucide/box"
# ⚠️ 由 tools/docsgen.py 從 content/tables/vehicle.zh-hans.md 生成，請勿手改；要改請改 content/ 下的源文件。 （本頁由 zh-hans 版腳本轉換而來，不是另譯）
---


# Vehicle Scatter { #vehicle }
!!! quote "注意事項"
    註：RWR統計版本為1.98.1（聖誕版本）。預覽已改為遊戲裡的 3D 模型與殘骸（`key="broken"`）：在預覽框上按住拖動可以旋轉視角，點右上角 ↻ 復位；打開頁面時會把全部載具（含其它樣式）的模型與貼圖一次加載並常駐，首次打開要等資源下完、縮略圖逐個渲染完成，之後滾動不再發請求。有其它樣式的載具（陣營塗裝、老兵包、老虎機的三態貼圖）會在「模型」「殘骸」右側多一個樣式按鈕，點開可選樣式。少數 3D 模型表現不出來的內容（成片的香蕉皮、掩體空投信標的標記、箱子裡的狗），插圖保留在備註列。

    特殊載具表來自steamapps\common\RunningWithRifles\media\packages\vanilla\factions文件夾中的green_default.resources

    普通載具表來自steamapps\common\RunningWithRifles\media\packages\vanilla\factions文件夾中的common.resources
    
    某些未生成載具是因為未裝載/地圖運行環境不同，或者只是中介載體只存在一瞬間，例如信號車只在Invasion有效，快速比賽模式無法正常生成，這些細節表中未進一步測試及標註。

<p class="kicker">TABLES · 233 項</p>

<div class="ts-search">
  <div class="ts-search__box">
    <span class="ts-search__icon" aria-hidden="true"></span>
    <input class="ts-search__input" type="search" autocomplete="off" spellcheck="false" placeholder="搜索名稱或引用值…" aria-label="搜索清單">
    <kbd class="ts-search__kbd">Ctrl K</kbd>
  </div>
  <p class="ts-search__meta">共 233 項 · 可搜名稱與引用值</p>
</div>


## 特殊載具表 <span class="ts-count">6 項</span> { #special }

**下表中的載具通常使用key進行生成，材質以及模型會隨陣營改變。**

| 預覽 | 名稱 | 備註 |
| --- | --- | --- |
|  | 吉普車<br>jeep |  |
|  | 步戰車<br>apc |  |
|  | 坦克<br>tank |  |
|  | 運貨卡車<br>transport_truck |  |
|  | 老兵包坦克<br>tank_alt |  |
|  | 不給玩家生成的坦克<br>tank_denied_player | 一種特殊的生成機制，玩家佔領這個據點後，裡面的tank不會生成。 |

## 普通載具表 <span class="ts-count">227 項</span> { #normal }

**下表中的載具使用tag進行生成。**

| 預覽 | 名稱 | 備註 |
| --- | --- | --- |
|  | 機槍悍馬<br>humvee.vehicle |  |
|  | 榴彈悍馬<br>humvee_gl.vehicle |  |
|  | 重生車<br>armored_truck.vehicle |  |
|  | 軍械車<br>mobile_armory.vehicle |  |
|  | 氣墊船<br>rubber_boat.vehicle |  |
|  | 巡邏艇<br>patrol_ship.vehicle |  |
|  | M113迫擊炮裝甲車<br>m113_tank_mortar.vehicle |  |
|  | 全地形車<br>atv_base.vehicle |  |
|  | 補給車<br>atv_armory.vehicle |  |
|  | 「陶」式反坦克導彈<br>tow.vehicle |  |
|  | 「陶」式反坦克導彈<br>tow_2.vehicle | 與上一條相比，可視為一次性部署物：被摧毀後十小時才會再次生成 |
|  | 沙袋<br>cover1.vehicle |  |
|  | 重機槍<br>deployable_mg.vehicle |  |
|  | 重機槍<br>deployable_mg_2.vehicle | 與上一條相比，可視為一次性部署物：被摧毀後十小時才會再次生成 |
|  | M134加特林機槍<br>deployable_minig.vehicle |  |
|  | M134加特林機槍<br>deployable_minig_2.vehicle | 與上一條相比，可視為一次性部署物：被摧毀後十小時才會再次生成 |
|  | 迫擊炮<br>mortar.vehicle |  |
|  | 迫擊炮<br>mortar_2.vehicle | 與上一條相比，可視為一次性部署物：被摧毀後十小時才會再次生成 |
|  | 自動榴彈發射器<br>deployable_gl.vehicle |  |
|  | 自動榴彈發射器<br>deployable_gl_2.vehicle | 與上一條相比，可視為一次性部署物：被摧毀後十小時才會再次生成 |
|  | 信號塔<br>radar_tower.vehicle |  |
|  | 油罐<br>gas_tank.vehicle |  |
|  | 無線電幹擾發生器<br>radio_jammer.vehicle |  |
|  | 無線電幹擾發生器<br>radio_jammer2.vehicle | 與上一條相比，可視為一次性部署物：被摧毀後十小時才會再次生成 |
|  | 水塔<br>water_tower.vehicle |  |
|  | 迫擊炮彈藥箱<br>mortar_ammunition_crates.vehicle |  |
|  | 重生信號彈<br>para_spawn.vehicle | 這是已激活狀態的重生信號彈 |
|  | 款式一棕色轎車<br>deco_car1_brown.vehicle |  |
|  | 款式一藍色轎車<br>deco_car1_blue.vehicle |  |
|  | 款式一黃色轎車<br>deco_car1_yellow.vehicle |  |
|  | 款式一黑色轎車<br>deco_car1_black.vehicle |  |
|  | 款式一白色轎車<br>deco_car1_white.vehicle |  |
|  | 款式一紅色轎車<br>deco_car1_red.vehicle |  |
|  | 款式一粉色轎車<br>deco_car1_pink.vehicle |  |
|  | 款式一綠色轎車<br>deco_car1_green.vehicle |  |
|  | 款式一轎車殘骸<br>deco_car1_broken.vehicle |  |
|  | 款式二紅色轎車<br>deco_car2_red.vehicle |  |
|  | 款式二綠色轎車<br>deco_car2_green.vehicle |  |
|  | 款式二黃色轎車<br>deco_car2_yellow.vehicle |  |
|  | 款式二白色轎車<br>deco_car2_white.vehicle |  |
|  | 款式二銀色轎車<br>deco_car2_silver.vehicle |  |
|  | 款式二灰色轎車<br>deco_car2_grey.vehicle |  |
|  | 款式二棕色轎車<br>deco_car2_brown.vehicle |  |
|  | 款式二藍色轎車<br>deco_car2_blue.vehicle |  |
|  | 款式二黑色轎車<br>deco_car2_black.vehicle |  |
|  | 款式二轎車殘骸<br>deco_car2_broken.vehicle |  |
|  | 款式三白色轎車<br>deco_car3_sky.vehicle |  |
|  | 款式三旅色轎車<br>deco_car3_green.vehicle |  |
|  | 款式三藍色轎車<br>deco_car3_blue.vehicle |  |
|  | 款式三紅色轎車<br>deco_car3_red.vehicle |  |
|  | 款式三黃色轎車<br>deco_car3_yellow.vehicle |  |
|  | 款式三黑色轎車<br>deco_car3_black.vehicle |  |
|  | 款式三轎車殘骸<br>deco_car3_broken.vehicle |  |
|  | 藍色麵包車<br>deco_van_blue.vehicle |  |
|  | 卡其色麵包車<br>deco_van_khaki.vehicle |  |
|  | 白色麵包車<br>deco_van_sky.vehicle |  |
|  | 棕色麵包車<br>deco_van_brown.vehicle |  |
|  | 黃色麵包車<br>deco_van_yellow.vehicle |  |
|  | 紅色麵包車<br>deco_van_red.vehicle |  |
|  | 綠色麵包車<br>deco_van_green.vehicle |  |
|  | 麵包車殘骸<br>deco_van_broken.vehicle |  |
|  | 紅色皮卡車<br>deco_pickup_red.vehicle |  |
|  | 黃色皮卡車<br>deco_pickup_yellow.vehicle |  |
|  | 藍色皮卡車<br>deco_pickup_blue.vehicle |  |
|  | 綠色皮卡車<br>deco_pickup_green.vehicle |  |
|  | 卡其色皮卡車<br>deco_pickup_khaki.vehicle |  |
|  | 皮卡車殘骸<br>deco_pickup_broken.vehicle |  |
|  | 一號賽車<br>racing_car1.vehicle |  |
|  | 二號賽車<br>racing_car2.vehicle |  |
|  | 三號賽車<br>racing_car3.vehicle |  |
|  | 四號賽車<br>racing_car4.vehicle |  |
|  | 五號賽車<br>racing_car5.vehicle |  |
|  | 六號賽車<br>racing_car6.vehicle |  |
|  | 七號賽車<br>racing_car7.vehicle |  |
|  | 八號賽車<br>racing_car8.vehicle |  |
|  | 垃圾箱<br>dumpster.vehicle |  |
|  | 拖拉機<br>tractor.vehicle |  |
|  | 火神坦克<br>vulcan_tank.vehicle |  |
|  | 沙漠巡邏車<br>buggy.vehicle |  |
|  | 武裝皮卡<br>technical.vehicle |  |
|  | 陶氏鼬鼠<br>wiesel_tow.vehicle |  |
|  | 陶氏鼬鼠空投信標<br>wiesel_spawn.vehicle | 會間隔性地持續生成 |
|  | 香蕉車<br>banana_car.vehicle |  |
|  | 香蕉車空投信標<br>banana_car_spawn.vehicle | 會間隔性地持續生成 |
|  | 香蕉皮生成器<br>banana_peel_spawner.vehicle | 會不斷吐出爆炸香蕉車的香蕉皮<br>會間隔性地持續生成，間隔很短<br>![](../../assets/tables/vehicle-scatter/050.png) |
|  | G17/A1兩棲戰車<br>aav7.vehicle |  |
|  | G17/A1兩棲戰車空投信標<br>aav7_spawn.vehicle | 會間隔性地持續生成 |
|  | 掩體空投信標<br>cover_crate_para.vehicle | 會間隔性地持續生成<br>![](../../assets/tables/vehicle-scatter/051.png) |
|  | 武裝卡車<br>guntruck.vehicle |  |
|  | 武裝卡車空投中介<br>guntruck_para.vehicle | 武裝卡車空投中介；只在開局生成一次，效果是投放一輛武裝卡車 |
|  | 武裝卡車空投信標<br>guntruck_spawn.vehicle | 會間隔性地持續生成 |
|  | 「黃蜂」導彈發射器<br>hornet.vehicle |  |
|  | 「黃蜂」導彈發射器<br>hornet_2.vehicle | 與上一條相比，可視為一次性部署物：被摧毀後十小時才會再次生成 |
|  | ACAV步兵戰車<br>m113_tank_acav.vehicle |  |
|  | ACAV步兵戰車空投信標<br>vulcan_acav_spawn.vehicle | 會間隔性地持續生成 |
|  | 機炮鼬鼠<br>wiesel_mk20.vehicle |  |
|  | NOXE Ghost導彈發射車<br>noxe.vehicle |  |
|  | SEV-90反戰車坦克<br>sev90.vehicle |  |
|  | Legion步兵坦克<br>legion.vehicle |  |
|  | 烈焰裝甲運輸車<br>flamer_tank.vehicle |  |
|  | M528火力支援車<br>m528.vehicle |  |
|  | VFS裝甲偵察車<br>vfs_at.vehicle |  |
|  | 導彈發射器<br>missile_launcher.vehicle |  |
|  | 軍工鏟刨的小掩體<br>sandbag_cover.vehicle |  |
|  | 狗狗箱子<br>dogcrate_para.vehicle | 在地面生成，隨後破裂並生成一隻狗<br>會間隔性地持續生成<br>![](../../assets/tables/vehicle-scatter/055.png) |
|  | 一級圓程式賽車<br>f1.vehicle |  |
|  | 一級圓程式賽車空投信標<br>f1_spawn.vehicle | 會間隔性地持續生成 |
|  | LAI-109多管火箭炮車<br>lai-109.vehicle |  |
|  | LAI-109多管火箭炮車空投信標<br>lai-109_spawn.vehicle | 會間隔性地持續生成 |
|  | LAILV-002裝甲運兵車<br>lailv-002.vehicle |  |
|  | LAILV-002裝甲運兵車空投信標<br>lailv-002_spawn.vehicle | 會間隔性地持續生成 |
|  | MMLS-528自行布雷系統<br>mmls-528.vehicle |  |
|  | MMLS-528自行布雷系統空投信標<br>mmls-528_spawn.vehicle | 會間隔性地持續生成 |
|  | 雪人<br>snowman.vehicle | 聖誕活動裡的休眠狀態小雪人；沒有腳本將它生成，因此只能被推着移動<br>無法激活 |
|  | 薑餅屋<br>gingerbread_house.vehicle |  |
|  | 聖誕大炮<br>xmas_cannon.vehicle |  |
|  | 貓頭炮<br>cat_blaster.vehicle |  |
|  | 洗冰車<br>resurfacer.vehicle |  |
|  | WFSP-03 瓦魯比亞坦克<br>warubia.vehicle |  |
|  | 聖誕運貨卡車<br>xmas_cargo_truck.vehicle |  |
|  | 螺旋火箭裝甲車<br>screw.vehicle |  |
|  | SEV-90自行迫擊炮<br>grkpbv90.vehicle |  |
|  | 老虎機<br>xmas_slot_machine.vehicle |  |
|  | WFSP-06 噴火推土機<br>flame_dozer.vehicle |  |
|  | 培養核心<br>wf_lab_core.vehicle |  |
|  | X化合物儲罐<br>wf_lab_tank.vehicle |  |
|  | 進料閥<br>wf_lab_valve.vehicle |  |
|  | 警報器<br>wf_lab_speaker.vehicle |  |
|  | 廣播喇叭<br>wf_town_speaker.vehicle |  |
|  | 黑貓坦克<br>darkcat_cub.vehicle |  |
|  | 金庫車<br>gj_gold_wagon.vehicle |  |
|  | 金庫手輪<br>gj_gold_wheel.vehicle | 手輪是金庫車側面的車門部件，沒有獨立模型 |
|  | 囚車<br>elf_prison_truck.vehicle |  |
|  | 啤酒瓶聖誕樹<br>xmas_bottle_tree.vehicle |  |
|  | 派對巴士<br>party_bus.vehicle |  |
|  | 拘留區牢門<br>detention_door.vehicle |  |
|  | 電話亭<br>phone_toilet.vehicle |  |
|  | X化合物運輸車<br>compound_x_truck.vehicle |  |
|  | 焚燒桶<br>gj_burn_barrel.vehicle |  |
|  | 信號車<br>radar_truck.vehicle | 在測試環境下未生成 |
|  | 粉嫩熊貓車<br>jeep_ee.vehicle | 在測試環境下未生成 |
|  | 運貨卡車<br>cargo_truck.vehicle | 在測試環境下未生成 |
|  | 運囚車<br>prison_bus.vehicle | 在測試環境下未生成 |
|  | 監獄大門<br>prison_door.vehicle | 在測試環境下未生成 |
|  | 監獄天窗<br>prison_hatch.vehicle | 在測試環境下未生成 |
|  | 雷達坦克<br>radar_tank.vehicle | 在測試環境下未生成 |
|  | 雷達坦克<br>radar_tank2.vehicle | 在測試環境下未生成 |
|  | emp中介<br>emp.vehicle | 在測試環境下未生成 |
|  | 冰淇淋車<br>icecream.vehicle | 在測試環境下未生成 |
|  | 救護車<br>medivan.vehicle | 在測試環境下未生成 |
|  | 修理臂<br>repair_crane.vehicle | 在測試環境下未生成 |
|  | 維修車<br>zjx19.vehicle | 在測試環境下未生成<br>這是老版本中已被刪除的維修車<br>新版本 zjx19_auto.vehicle 未記錄在 common.resources 中，同樣無法生成 |
|  | 維修車空投信標<br>zjx19_spawn.vehicle | 在測試環境下未生成，原因同上 |
|  | 聖誕快樂車<br>jeep_xmas.vehicle | 在測試環境下未生成 |
|  | 聖誕快樂車空投信標<br>jeep_xmas_spawn.vehicle | 在測試環境下未生成 |
|  | [不到是啥]<br>fuel_puddle.vehicle |  |
|  | [不到是啥]<br>flame_dozer_turret_wreck.vehicle |  |
|  | [不到是啥]<br>oil_puddle.vehicle |  |
|  | [不到是啥]<br>gj_heli_seat.vehicle |  |
|  | [不到是啥]<br>wf_radio_seat.vehicle |  |
|  | [不到是啥]<br>gj_huey_wreck.vehicle |  |
|  | [不到是啥]<br>gj_huey_idle.vehicle |  |
|  | [不到是啥]<br>orbital_junk_debris_base.vehicle |  |
|  | [不到是啥]<br>flare_checkpoint.vehicle | 在測試環境下未生成 |
|  | [不到是啥]<br>heli_extraction_broken.vehicle | 在測試環境下未生成 |
|  | [不到是啥]<br>heli_broken1.vehicle | 在測試環境下未生成 |
|  | [不到是啥]<br>heli_broken2.vehicle | 在測試環境下未生成 |
|  | [不到是啥]<br>cargo_helicopter_broken.vehicle | 在測試環境下未生成 |
|  | [不到是啥]<br>cargo_helicopter.vehicle | 在測試環境下未生成 |
|  | [不到是啥]<br>tank_trap.vehicle | 在測試環境下未生成 |
|  | [不到是啥]<br>special_cargo_vehicle1.vehicle | 在測試環境下未生成 |
|  | [不到是啥]<br>special_cargo_vehicle2.vehicle | 在測試環境下未生成 |
|  | [不到是啥]<br>special_cargo_vehicle3.vehicle | 在測試環境下未生成 |
|  | [不到是啥]<br>special_cargo_vehicle4.vehicle | 在測試環境下未生成 |
|  | [不到是啥]<br>special_cargo_vehicle5.vehicle | 在測試環境下未生成 |
|  | [不到是啥]<br>special_crate1.vehicle | 在測試環境下未生成 |
|  | [不到是啥]<br>special_crate2.vehicle | 在測試環境下未生成 |
|  | [不到是啥]<br>special_crate3.vehicle | 在測試環境下未生成 |
|  | [不到是啥]<br>special_crate4.vehicle | 在測試環境下未生成 |
|  | [不到是啥]<br>special_crate5.vehicle | 在測試環境下未生成 |
|  | [不到是啥]<br>special_crate6.vehicle | 在測試環境下未生成 |
|  | [不到是啥]<br>special_crate7.vehicle | 在測試環境下未生成 |
|  | [不到是啥]<br>special_crate8.vehicle | 在測試環境下未生成 |
|  | [不到是啥]<br>special_crate9.vehicle | 在測試環境下未生成 |
|  | [不到是啥]<br>special_crate10.vehicle | 在測試環境下未生成 |
|  | [不到是啥]<br>special_crate11.vehicle | 在測試環境下未生成 |
|  | [不到是啥]<br>special_crate12.vehicle | 在測試環境下未生成 |
|  | [不到是啥]<br>special_crate13.vehicle | 在測試環境下未生成 |
|  | [不到是啥]<br>special_crate14.vehicle | 在測試環境下未生成 |
|  | [不到是啥]<br>special_crate15.vehicle | 在測試環境下未生成 |
|  | [不到是啥]<br>special_crate16.vehicle | 在測試環境下未生成 |
|  | [不到是啥]<br>special_crate17.vehicle | 在測試環境下未生成 |
|  | [不到是啥]<br>special_crate18.vehicle | 在測試環境下未生成 |
|  | [不到是啥]<br>special_crate19.vehicle | 在測試環境下未生成 |
|  | [不到是啥]<br>special_crate20.vehicle | 在測試環境下未生成 |
|  | [不到是啥]<br>special_crate21.vehicle | 在測試環境下未生成 |
|  | [不到是啥]<br>special_crate22.vehicle | 在測試環境下未生成 |
|  | [不到是啥]<br>special_crate23.vehicle | 在測試環境下未生成 |
|  | [不到是啥]<br>special_crate24.vehicle | 在測試環境下未生成 |
|  | [不到是啥]<br>special_crate25.vehicle | 在測試環境下未生成 |
|  | [不到是啥]<br>special_crate26.vehicle | 在測試環境下未生成 |
|  | [不到是啥]<br>special_crate27.vehicle | 在測試環境下未生成 |
|  | [不到是啥]<br>special_crate28.vehicle | 在測試環境下未生成 |
|  | [不到是啥]<br>special_crate29.vehicle | 在測試環境下未生成 |
|  | [不到是啥]<br>special_crate30.vehicle | 在測試環境下未生成 |
|  | [不到是啥]<br>special_crate31.vehicle | 在測試環境下未生成 |
|  | [不到是啥]<br>special_crate32.vehicle | 在測試環境下未生成 |
|  | [不到是啥]<br>special_crate33.vehicle | 在測試環境下未生成 |
|  | [不到是啥]<br>special_crate34.vehicle | 在測試環境下未生成 |
|  | [不到是啥]<br>special_crate35.vehicle | 在測試環境下未生成 |
|  | [不到是啥]<br>special_crate36.vehicle | 在測試環境下未生成 |
|  | [不到是啥]<br>special_crate37.vehicle | 在測試環境下未生成 |
|  | [不到是啥]<br>special_crate38.vehicle | 在測試環境下未生成 |
|  | [不到是啥]<br>special_crate39.vehicle | 在測試環境下未生成 |
|  | [不到是啥]<br>special_crate40.vehicle | 在測試環境下未生成 |
|  | [不到是啥]<br>special_crate41.vehicle | 在測試環境下未生成 |
|  | [不到是啥]<br>special_crate_wood1.vehicle | 在測試環境下未生成 |
|  | [不到是啥]<br>special_crate_wood2.vehicle | 在測試環境下未生成 |
|  | [不到是啥]<br>special_crate_wood3.vehicle | 在測試環境下未生成 |
|  | [不到是啥]<br>special_crate_wood4.vehicle | 在測試環境下未生成 |
|  | [不到是啥]<br>special_crate_wood5.vehicle | 在測試環境下未生成 |
|  | [不到是啥]<br>special_crate_wood6.vehicle | 在測試環境下未生成 |
|  | [不到是啥]<br>special_crate_wood7.vehicle | 在測試環境下未生成 |
|  | [不到是啥]<br>special_crate_wood8.vehicle | 在測試環境下未生成 |
|  | [不到是啥]<br>special_crate_wood9.vehicle | 在測試環境下未生成 |
|  | [不到是啥]<br>special_crate_wood10.vehicle | 在測試環境下未生成 |
|  | [不到是啥]<br>repair.vehicle | 在測試環境下未生成 |
