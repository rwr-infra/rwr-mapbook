---
nav_label: "Vehicle Scatter"
title: "Vehicle Scatter"
description: "载具清单。"
icon: "lucide/box"
# ⚠️ 由 tools/docsgen.py 从 content/tables/vehicle.zh-hans.md 生成，请勿手改；要改请改 content/ 下的源文件。
---


# Vehicle Scatter { #vehicle }
!!! quote "注意事项"
    注：RWR统计版本为1.98.1（圣诞版本）。预览已改为游戏里的 3D 模型与残骸（`key="broken"`）：在预览框上按住拖动可以旋转视角，点右上角 ↻ 复位；打开页面时会把全部载具（含其它样式）的模型与贴图一次加载并常驻，首次打开要等资源下完、缩略图逐个渲染完成，之后滚动不再发请求。有其它样式的载具（阵营涂装、老兵包、老虎机的三态贴图）会在「模型」「残骸」右侧多一个样式按钮，点开可选样式。少数 3D 模型表现不出来的内容（成片的香蕉皮、掩体空投信标的标记、箱子里的狗），插图保留在备注列。

    特殊载具表来自steamapps\common\RunningWithRifles\media\packages\vanilla\factions文件夹中的green_default.resources

    普通载具表来自steamapps\common\RunningWithRifles\media\packages\vanilla\factions文件夹中的common.resources
    
    某些未生成载具是因为未装载/地图运行环境不同，或者只是中介载体只存在一瞬间，例如信号车只在Invasion有效，快速比赛模式无法正常生成，这些细节表中未进一步测试及标注。

<p class="kicker">TABLES · 233 项</p>

<div class="ts-search">
  <div class="ts-search__box">
    <span class="ts-search__icon" aria-hidden="true"></span>
    <input class="ts-search__input" type="search" autocomplete="off" spellcheck="false" placeholder="搜索名称或引用值…" aria-label="搜索清单">
    <kbd class="ts-search__kbd">Ctrl K</kbd>
  </div>
  <p class="ts-search__meta">共 233 项 · 可搜名称与引用值</p>
</div>


## 特殊载具表 <span class="ts-count">6 项</span> { #special }

**下表中的载具通常使用key进行生成，材质以及模型会随阵营改变。**

| 预览 | 名称 | 备注 |
| --- | --- | --- |
|  | 吉普车<br>jeep |  |
|  | 步战车<br>apc |  |
|  | 坦克<br>tank |  |
|  | 运货卡车<br>transport_truck |  |
|  | 老兵包坦克<br>tank_alt |  |
|  | 不给玩家生成的坦克<br>tank_denied_player | 一种特殊的生成机制，玩家占领这个据点后，里面的tank不会生成。 |

## 普通载具表 <span class="ts-count">227 项</span> { #normal }

**下表中的载具使用tag进行生成。**

| 预览 | 名称 | 备注 |
| --- | --- | --- |
|  | 机枪悍马<br>humvee.vehicle |  |
|  | 榴弹悍马<br>humvee_gl.vehicle |  |
|  | 重生车<br>armored_truck.vehicle |  |
|  | 军械车<br>mobile_armory.vehicle |  |
|  | 气垫船<br>rubber_boat.vehicle |  |
|  | 巡逻艇<br>patrol_ship.vehicle |  |
|  | M113迫击炮装甲车<br>m113_tank_mortar.vehicle |  |
|  | 全地形车<br>atv_base.vehicle |  |
|  | 补给车<br>atv_armory.vehicle |  |
|  | “陶”式反坦克导弹<br>tow.vehicle |  |
|  | “陶”式反坦克导弹<br>tow_2.vehicle | 与上一条相比，可视为一次性部署物：被摧毁后十小时才会再次生成 |
|  | 沙袋<br>cover1.vehicle |  |
|  | 重机枪<br>deployable_mg.vehicle |  |
|  | 重机枪<br>deployable_mg_2.vehicle | 与上一条相比，可视为一次性部署物：被摧毁后十小时才会再次生成 |
|  | M134加特林机枪<br>deployable_minig.vehicle |  |
|  | M134加特林机枪<br>deployable_minig_2.vehicle | 与上一条相比，可视为一次性部署物：被摧毁后十小时才会再次生成 |
|  | 迫击炮<br>mortar.vehicle |  |
|  | 迫击炮<br>mortar_2.vehicle | 与上一条相比，可视为一次性部署物：被摧毁后十小时才会再次生成 |
|  | 自动榴弹发射器<br>deployable_gl.vehicle |  |
|  | 自动榴弹发射器<br>deployable_gl_2.vehicle | 与上一条相比，可视为一次性部署物：被摧毁后十小时才会再次生成 |
|  | 信号塔<br>radar_tower.vehicle |  |
|  | 油罐<br>gas_tank.vehicle |  |
|  | 无线电干扰发生器<br>radio_jammer.vehicle |  |
|  | 无线电干扰发生器<br>radio_jammer2.vehicle | 与上一条相比，可视为一次性部署物：被摧毁后十小时才会再次生成 |
|  | 水塔<br>water_tower.vehicle |  |
|  | 迫击炮弹药箱<br>mortar_ammunition_crates.vehicle |  |
|  | 重生信号弹<br>para_spawn.vehicle | 这是已激活状态的重生信号弹 |
|  | 款式一棕色轿车<br>deco_car1_brown.vehicle |  |
|  | 款式一蓝色轿车<br>deco_car1_blue.vehicle |  |
|  | 款式一黄色轿车<br>deco_car1_yellow.vehicle |  |
|  | 款式一黑色轿车<br>deco_car1_black.vehicle |  |
|  | 款式一白色轿车<br>deco_car1_white.vehicle |  |
|  | 款式一红色轿车<br>deco_car1_red.vehicle |  |
|  | 款式一粉色轿车<br>deco_car1_pink.vehicle |  |
|  | 款式一绿色轿车<br>deco_car1_green.vehicle |  |
|  | 款式一轿车残骸<br>deco_car1_broken.vehicle |  |
|  | 款式二红色轿车<br>deco_car2_red.vehicle |  |
|  | 款式二绿色轿车<br>deco_car2_green.vehicle |  |
|  | 款式二黄色轿车<br>deco_car2_yellow.vehicle |  |
|  | 款式二白色轿车<br>deco_car2_white.vehicle |  |
|  | 款式二银色轿车<br>deco_car2_silver.vehicle |  |
|  | 款式二灰色轿车<br>deco_car2_grey.vehicle |  |
|  | 款式二棕色轿车<br>deco_car2_brown.vehicle |  |
|  | 款式二蓝色轿车<br>deco_car2_blue.vehicle |  |
|  | 款式二黑色轿车<br>deco_car2_black.vehicle |  |
|  | 款式二轿车残骸<br>deco_car2_broken.vehicle |  |
|  | 款式三白色轿车<br>deco_car3_sky.vehicle |  |
|  | 款式三旅色轿车<br>deco_car3_green.vehicle |  |
|  | 款式三蓝色轿车<br>deco_car3_blue.vehicle |  |
|  | 款式三红色轿车<br>deco_car3_red.vehicle |  |
|  | 款式三黄色轿车<br>deco_car3_yellow.vehicle |  |
|  | 款式三黑色轿车<br>deco_car3_black.vehicle |  |
|  | 款式三轿车残骸<br>deco_car3_broken.vehicle |  |
|  | 蓝色面包车<br>deco_van_blue.vehicle |  |
|  | 卡其色面包车<br>deco_van_khaki.vehicle |  |
|  | 白色面包车<br>deco_van_sky.vehicle |  |
|  | 棕色面包车<br>deco_van_brown.vehicle |  |
|  | 黄色面包车<br>deco_van_yellow.vehicle |  |
|  | 红色面包车<br>deco_van_red.vehicle |  |
|  | 绿色面包车<br>deco_van_green.vehicle |  |
|  | 面包车残骸<br>deco_van_broken.vehicle |  |
|  | 红色皮卡车<br>deco_pickup_red.vehicle |  |
|  | 黄色皮卡车<br>deco_pickup_yellow.vehicle |  |
|  | 蓝色皮卡车<br>deco_pickup_blue.vehicle |  |
|  | 绿色皮卡车<br>deco_pickup_green.vehicle |  |
|  | 卡其色皮卡车<br>deco_pickup_khaki.vehicle |  |
|  | 皮卡车残骸<br>deco_pickup_broken.vehicle |  |
|  | 一号赛车<br>racing_car1.vehicle |  |
|  | 二号赛车<br>racing_car2.vehicle |  |
|  | 三号赛车<br>racing_car3.vehicle |  |
|  | 四号赛车<br>racing_car4.vehicle |  |
|  | 五号赛车<br>racing_car5.vehicle |  |
|  | 六号赛车<br>racing_car6.vehicle |  |
|  | 七号赛车<br>racing_car7.vehicle |  |
|  | 八号赛车<br>racing_car8.vehicle |  |
|  | 垃圾箱<br>dumpster.vehicle |  |
|  | 拖拉机<br>tractor.vehicle |  |
|  | 火神坦克<br>vulcan_tank.vehicle |  |
|  | 沙漠巡逻车<br>buggy.vehicle |  |
|  | 武装皮卡<br>technical.vehicle |  |
|  | 陶氏鼬鼠<br>wiesel_tow.vehicle |  |
|  | 陶氏鼬鼠空投信标<br>wiesel_spawn.vehicle | 会间隔性地持续生成 |
|  | 香蕉车<br>banana_car.vehicle |  |
|  | 香蕉车空投信标<br>banana_car_spawn.vehicle | 会间隔性地持续生成 |
|  | 香蕉皮生成器<br>banana_peel_spawner.vehicle | 会不断吐出爆炸香蕉车的香蕉皮<br>会间隔性地持续生成，间隔很短<br>![](../assets/tables/vehicle-scatter/050.png) |
|  | G17/A1两栖战车<br>aav7.vehicle |  |
|  | G17/A1两栖战车空投信标<br>aav7_spawn.vehicle | 会间隔性地持续生成 |
|  | 掩体空投信标<br>cover_crate_para.vehicle | 会间隔性地持续生成<br>![](../assets/tables/vehicle-scatter/051.png) |
|  | 武装卡车<br>guntruck.vehicle |  |
|  | 武装卡车空投中介<br>guntruck_para.vehicle | 武装卡车空投中介；只在开局生成一次，效果是投放一辆武装卡车 |
|  | 武装卡车空投信标<br>guntruck_spawn.vehicle | 会间隔性地持续生成 |
|  | “黄蜂”导弹发射器<br>hornet.vehicle |  |
|  | “黄蜂”导弹发射器<br>hornet_2.vehicle | 与上一条相比，可视为一次性部署物：被摧毁后十小时才会再次生成 |
|  | ACAV步兵战车<br>m113_tank_acav.vehicle |  |
|  | ACAV步兵战车空投信标<br>vulcan_acav_spawn.vehicle | 会间隔性地持续生成 |
|  | 机炮鼬鼠<br>wiesel_mk20.vehicle |  |
|  | NOXE Ghost导弹发射车<br>noxe.vehicle |  |
|  | SEV-90反战车坦克<br>sev90.vehicle |  |
|  | Legion步兵坦克<br>legion.vehicle |  |
|  | 烈焰装甲运输车<br>flamer_tank.vehicle |  |
|  | M528火力支援车<br>m528.vehicle |  |
|  | VFS装甲侦察车<br>vfs_at.vehicle |  |
|  | 导弹发射器<br>missile_launcher.vehicle |  |
|  | 军工铲刨的小掩体<br>sandbag_cover.vehicle |  |
|  | 狗狗箱子<br>dogcrate_para.vehicle | 在地面生成，随后破裂并生成一只狗<br>会间隔性地持续生成<br>![](../assets/tables/vehicle-scatter/055.png) |
|  | 一级圆程式赛车<br>f1.vehicle |  |
|  | 一级圆程式赛车空投信标<br>f1_spawn.vehicle | 会间隔性地持续生成 |
|  | LAI-109多管火箭炮车<br>lai-109.vehicle |  |
|  | LAI-109多管火箭炮车空投信标<br>lai-109_spawn.vehicle | 会间隔性地持续生成 |
|  | LAILV-002装甲运兵车<br>lailv-002.vehicle |  |
|  | LAILV-002装甲运兵车空投信标<br>lailv-002_spawn.vehicle | 会间隔性地持续生成 |
|  | MMLS-528自行布雷系统<br>mmls-528.vehicle |  |
|  | MMLS-528自行布雷系统空投信标<br>mmls-528_spawn.vehicle | 会间隔性地持续生成 |
|  | 雪人<br>snowman.vehicle | 圣诞活动里的休眠状态小雪人；没有脚本将它生成，因此只能被推着移动<br>无法激活 |
|  | 姜饼屋<br>gingerbread_house.vehicle |  |
|  | 圣诞大炮<br>xmas_cannon.vehicle |  |
|  | 猫头炮<br>cat_blaster.vehicle |  |
|  | 洗冰车<br>resurfacer.vehicle |  |
|  | WFSP-03 瓦鲁比亚坦克<br>warubia.vehicle |  |
|  | 圣诞运货卡车<br>xmas_cargo_truck.vehicle |  |
|  | 螺旋火箭装甲车<br>screw.vehicle |  |
|  | SEV-90自行迫击炮<br>grkpbv90.vehicle |  |
|  | 老虎机<br>xmas_slot_machine.vehicle |  |
|  | WFSP-06 喷火推土机<br>flame_dozer.vehicle |  |
|  | 培养核心<br>wf_lab_core.vehicle |  |
|  | X化合物储罐<br>wf_lab_tank.vehicle |  |
|  | 进料阀<br>wf_lab_valve.vehicle |  |
|  | 警报器<br>wf_lab_speaker.vehicle |  |
|  | 广播喇叭<br>wf_town_speaker.vehicle |  |
|  | 黑猫坦克<br>darkcat_cub.vehicle |  |
|  | 金库车<br>gj_gold_wagon.vehicle |  |
|  | 金库手轮<br>gj_gold_wheel.vehicle | 手轮是金库车侧面的车门部件，没有独立模型 |
|  | 囚车<br>elf_prison_truck.vehicle |  |
|  | 啤酒瓶圣诞树<br>xmas_bottle_tree.vehicle |  |
|  | 派对巴士<br>party_bus.vehicle |  |
|  | 拘留区牢门<br>detention_door.vehicle |  |
|  | 电话亭<br>phone_toilet.vehicle |  |
|  | X化合物运输车<br>compound_x_truck.vehicle |  |
|  | 焚烧桶<br>gj_burn_barrel.vehicle |  |
|  | 信号车<br>radar_truck.vehicle | 在测试环境下未生成 |
|  | 粉嫩熊猫车<br>jeep_ee.vehicle | 在测试环境下未生成 |
|  | 运货卡车<br>cargo_truck.vehicle | 在测试环境下未生成 |
|  | 运囚车<br>prison_bus.vehicle | 在测试环境下未生成 |
|  | 监狱大门<br>prison_door.vehicle | 在测试环境下未生成 |
|  | 监狱天窗<br>prison_hatch.vehicle | 在测试环境下未生成 |
|  | 雷达坦克<br>radar_tank.vehicle | 在测试环境下未生成 |
|  | 雷达坦克<br>radar_tank2.vehicle | 在测试环境下未生成 |
|  | emp中介<br>emp.vehicle | 在测试环境下未生成 |
|  | 冰淇淋车<br>icecream.vehicle | 在测试环境下未生成 |
|  | 救护车<br>medivan.vehicle | 在测试环境下未生成 |
|  | 修理臂<br>repair_crane.vehicle | 在测试环境下未生成 |
|  | 维修车<br>zjx19.vehicle | 在测试环境下未生成<br>这是老版本中已被删除的维修车<br>新版本 zjx19_auto.vehicle 未记录在 common.resources 中，同样无法生成 |
|  | 维修车空投信标<br>zjx19_spawn.vehicle | 在测试环境下未生成，原因同上 |
|  | 圣诞快乐车<br>jeep_xmas.vehicle | 在测试环境下未生成 |
|  | 圣诞快乐车空投信标<br>jeep_xmas_spawn.vehicle | 在测试环境下未生成 |
|  | [不到是啥]<br>fuel_puddle.vehicle |  |
|  | [不到是啥]<br>flame_dozer_turret_wreck.vehicle |  |
|  | [不到是啥]<br>oil_puddle.vehicle |  |
|  | [不到是啥]<br>gj_heli_seat.vehicle |  |
|  | [不到是啥]<br>wf_radio_seat.vehicle |  |
|  | [不到是啥]<br>gj_huey_wreck.vehicle |  |
|  | [不到是啥]<br>gj_huey_idle.vehicle |  |
|  | [不到是啥]<br>orbital_junk_debris_base.vehicle |  |
|  | [不到是啥]<br>flare_checkpoint.vehicle | 在测试环境下未生成 |
|  | [不到是啥]<br>heli_extraction_broken.vehicle | 在测试环境下未生成 |
|  | [不到是啥]<br>heli_broken1.vehicle | 在测试环境下未生成 |
|  | [不到是啥]<br>heli_broken2.vehicle | 在测试环境下未生成 |
|  | [不到是啥]<br>cargo_helicopter_broken.vehicle | 在测试环境下未生成 |
|  | [不到是啥]<br>cargo_helicopter.vehicle | 在测试环境下未生成 |
|  | [不到是啥]<br>tank_trap.vehicle | 在测试环境下未生成 |
|  | [不到是啥]<br>special_cargo_vehicle1.vehicle | 在测试环境下未生成 |
|  | [不到是啥]<br>special_cargo_vehicle2.vehicle | 在测试环境下未生成 |
|  | [不到是啥]<br>special_cargo_vehicle3.vehicle | 在测试环境下未生成 |
|  | [不到是啥]<br>special_cargo_vehicle4.vehicle | 在测试环境下未生成 |
|  | [不到是啥]<br>special_cargo_vehicle5.vehicle | 在测试环境下未生成 |
|  | [不到是啥]<br>special_crate1.vehicle | 在测试环境下未生成 |
|  | [不到是啥]<br>special_crate2.vehicle | 在测试环境下未生成 |
|  | [不到是啥]<br>special_crate3.vehicle | 在测试环境下未生成 |
|  | [不到是啥]<br>special_crate4.vehicle | 在测试环境下未生成 |
|  | [不到是啥]<br>special_crate5.vehicle | 在测试环境下未生成 |
|  | [不到是啥]<br>special_crate6.vehicle | 在测试环境下未生成 |
|  | [不到是啥]<br>special_crate7.vehicle | 在测试环境下未生成 |
|  | [不到是啥]<br>special_crate8.vehicle | 在测试环境下未生成 |
|  | [不到是啥]<br>special_crate9.vehicle | 在测试环境下未生成 |
|  | [不到是啥]<br>special_crate10.vehicle | 在测试环境下未生成 |
|  | [不到是啥]<br>special_crate11.vehicle | 在测试环境下未生成 |
|  | [不到是啥]<br>special_crate12.vehicle | 在测试环境下未生成 |
|  | [不到是啥]<br>special_crate13.vehicle | 在测试环境下未生成 |
|  | [不到是啥]<br>special_crate14.vehicle | 在测试环境下未生成 |
|  | [不到是啥]<br>special_crate15.vehicle | 在测试环境下未生成 |
|  | [不到是啥]<br>special_crate16.vehicle | 在测试环境下未生成 |
|  | [不到是啥]<br>special_crate17.vehicle | 在测试环境下未生成 |
|  | [不到是啥]<br>special_crate18.vehicle | 在测试环境下未生成 |
|  | [不到是啥]<br>special_crate19.vehicle | 在测试环境下未生成 |
|  | [不到是啥]<br>special_crate20.vehicle | 在测试环境下未生成 |
|  | [不到是啥]<br>special_crate21.vehicle | 在测试环境下未生成 |
|  | [不到是啥]<br>special_crate22.vehicle | 在测试环境下未生成 |
|  | [不到是啥]<br>special_crate23.vehicle | 在测试环境下未生成 |
|  | [不到是啥]<br>special_crate24.vehicle | 在测试环境下未生成 |
|  | [不到是啥]<br>special_crate25.vehicle | 在测试环境下未生成 |
|  | [不到是啥]<br>special_crate26.vehicle | 在测试环境下未生成 |
|  | [不到是啥]<br>special_crate27.vehicle | 在测试环境下未生成 |
|  | [不到是啥]<br>special_crate28.vehicle | 在测试环境下未生成 |
|  | [不到是啥]<br>special_crate29.vehicle | 在测试环境下未生成 |
|  | [不到是啥]<br>special_crate30.vehicle | 在测试环境下未生成 |
|  | [不到是啥]<br>special_crate31.vehicle | 在测试环境下未生成 |
|  | [不到是啥]<br>special_crate32.vehicle | 在测试环境下未生成 |
|  | [不到是啥]<br>special_crate33.vehicle | 在测试环境下未生成 |
|  | [不到是啥]<br>special_crate34.vehicle | 在测试环境下未生成 |
|  | [不到是啥]<br>special_crate35.vehicle | 在测试环境下未生成 |
|  | [不到是啥]<br>special_crate36.vehicle | 在测试环境下未生成 |
|  | [不到是啥]<br>special_crate37.vehicle | 在测试环境下未生成 |
|  | [不到是啥]<br>special_crate38.vehicle | 在测试环境下未生成 |
|  | [不到是啥]<br>special_crate39.vehicle | 在测试环境下未生成 |
|  | [不到是啥]<br>special_crate40.vehicle | 在测试环境下未生成 |
|  | [不到是啥]<br>special_crate41.vehicle | 在测试环境下未生成 |
|  | [不到是啥]<br>special_crate_wood1.vehicle | 在测试环境下未生成 |
|  | [不到是啥]<br>special_crate_wood2.vehicle | 在测试环境下未生成 |
|  | [不到是啥]<br>special_crate_wood3.vehicle | 在测试环境下未生成 |
|  | [不到是啥]<br>special_crate_wood4.vehicle | 在测试环境下未生成 |
|  | [不到是啥]<br>special_crate_wood5.vehicle | 在测试环境下未生成 |
|  | [不到是啥]<br>special_crate_wood6.vehicle | 在测试环境下未生成 |
|  | [不到是啥]<br>special_crate_wood7.vehicle | 在测试环境下未生成 |
|  | [不到是啥]<br>special_crate_wood8.vehicle | 在测试环境下未生成 |
|  | [不到是啥]<br>special_crate_wood9.vehicle | 在测试环境下未生成 |
|  | [不到是啥]<br>special_crate_wood10.vehicle | 在测试环境下未生成 |
|  | [不到是啥]<br>repair.vehicle | 在测试环境下未生成 |
