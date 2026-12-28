---
nav_label: "准备工作"
title: "准备工作"
icon: "lucide/download"
description: "下载后的配置、与 RWR 地图文件夹的联接，以及开启自由视角。"
# ⚠️ 由 tools/docsgen.py 从 content/prepare/index.zh-hans.md 生成，请勿手改；要改请改 content/ 下的源文件。
hide: [navigation]
---

# 准备工作 { #prepare }

<div class="grid cards" markdown>

-   __1 · 安装地编并熟悉环境__ <span class="badge badge--required">必须</span>

    ---

    解压完本体后了解一下相关文件夹\~

    [:octicons-arrow-right-24: 跳到这一节](#setup)

-   __2 · 联接文件夹__ <span class="badge badge--optional">可选</span>

    ---

    使用 CMD 命令让你的地图在保存时直接同步到 RWR 的地图路径中。

    [:octicons-arrow-right-24: 跳到这一节](#sync)

-   __3 · 开启 RWR 自由视角__ <span class="badge badge--optional">可选</span>

    ---

    使用 Debug 模式开启自由视角，让检视地图更方便。

    [:octicons-arrow-right-24: 跳到这一节](#camera-mod)

</div>

## 一、安装地编并熟悉环境 { #setup }

1. 下载[最新版本地编](../download/index.md#download)后，将文件解压到你自己喜欢的路径，推荐使用英文路径防止出现神秘小问题。

    ![](../assets/img/001.png)

    /// caption
    
    ///





2. 只看组件文件夹 `assaumbles` 、地图文件夹 `map` 、模板文件夹 `templates` 这三个就行，别的都和日常使用没太大关系。

    ![](../assets/img/581.png)

    /// caption
    
    ///

3. `assaumbles` 文件夹用于存放 `.asmb` 后缀的组件，可在群文件或[组件下载区](../download/index.md#prefabs)获取，组件在大部分情况下都不受模板限制，可在地编直接摆放。

    ![](../assets/img/582.png)

    /// caption
    
    ///


4. `map` 文件夹用于存放包含 `.svg` 在内的所有项目工程文件，在最新版本地编中自带例子文件。<br>这个文件夹中只能包含单张 `.svg` 地图以及相关配置文件，启动地编后将直接读取这个文件夹的内容进行后面的修改工作。

![](../assets/img/005.png)
{: style="text-align: center;" }

5. `templates` 文件夹用于存放 `.svg` 模板，在最新版本地编中自带一个普通模式的模板，可在群文件或[模板下载区](../download/index.md#materials)获取其它模板。<br>RWR 原版地图一共分为三个模式：普通模式、沙漠模式、雪地模式，用哪个模式就要装对应的模板，三个模式也分别对应 RWR 中 `vanilla` 、 `vanilla.desert` 、 `vanilla.winter` 这三个不同文件夹，因此在后续文件夹联接的时候也要注意这点，如果你选择了雪地模板但是存到了 `vanilla` 文件夹中，那么地图将不会被 RWR 正常打开。<br>
当然，你也可以把你地图文件夹中的 .svg 文件直接复制到 templates 文件夹中充当模板，虽然这个原生模板没经过人工完善，但仍然可以和你选的地图较好适配。<br>

    ![](../assets/img/003.png)


## 二、联接文件夹 { #sync }

地编与游戏打开的目录并不相同，在你保存完地图后需要将相关文件手动复制粘贴到 RWR 的地图路径中才能被 RWR 读取到。用这个方法就能免去这一步。

1. 按 ++win+r++，输入 `cmd`，打开命令提示符。

    ![](../assets/img/006.png)

    /// caption
    Win+R打开运行框，输入 cmd
    ///

    ![](../assets/img/007.png)

    /// caption
    打开的 cmd 界面
    ///

2. 输入下面这条命令：

    ```text
    mklink /J "RWR要创建的地图文件夹" "地编的文件夹"
    ```

    !!! warning "两个路径都要按自己的来"
        每个人的路径都不一样，按自己的填。

        第一个路径所指定的文件夹要保证执行命令之前它未被创建，否则会提示文件夹已存在，进而无法进行联接。

    ![](../assets/img/008.png)

    /// caption
    输入 mklink 命令
    ///

3. 完成后应该是这样：

    ![](../assets/img/009.png)

    /// caption
    创建成功
    ///

## 三、开启 RWR 自由视角 { #camera-mod }

1. 在 Steam 游戏库里右键 RWR → 属性，在**启动选项**里填入 debugmode、no_simulation、auto_update_tree_foliage、big_water（ skip_nat_server_usage 与本文无关，但是为方便复制就加到下面了）：

    ```text
    skip_nat_server_usage debugmode no_simulation auto_update_tree_foliage big_water
    ```

    ![](../assets/img/010.png)

    /// caption
    填入启动选项
    ///

    !!! warning "添加了 debugmode 后无法加入多人服务器，需删除 debugmode 代码再次运行游戏。"

    ??? quote "其实只加 debugmode 这一条就行"
        加 debugmode 这一条可以正常使用 F4 开启自由视角了，剩下的启动项代码是配置游戏自带的相机 mod 的，这个 mod 可以实现扩大渲染范围/开启特殊视图等功能。

2. 打开游戏，点「开始新的快速比赛模式」，然后点「加载模组」。

    ![](../assets/img/011.png)

3. 选中 Camera mod。

    ![](../assets/img/012.png)

    /// caption
    选中 Camera mod
    ///

4. 进入地图，按 ++f4++ 移动鼠标，看看有没有反应。

    ![](../assets/img/013.png)

    /// caption
    进入地图按 F4
    ///

    ### 相关快捷键

    | 按键 | 作用 |
    | --- | --- |
    | ++f2++ | 调整阴影渲染 |    
    | ++f3++ | 开关暗角滤镜，曾被用来拍宣传片 |
    | ++f4++ | 开关自由视角 |
    | ++f5++ | 开关法线视图，用来查看碰撞箱|
    | ++f6++ | 在清晨 / 傍晚之间切换 |
    | ++f7++ | 开关 GUI 显示 |
    | ++f8++ | 重载指定资源数据，说明见下 |
    | ++f9++ | 开关性能与状态数据表 |
    | ++ctrl+f7++ | 使游戏获胜 |
    | ++ctrl+f8++ | 重载全部资源数据 |
    | ++ctrl+f9++ | 开关模型线视图，用来查看几何结构 |    
    | ++f4++前提下++1++ | 开关小兵模型显示 |
    | ++3++ | 开关Mesh、Building、大部分Wall模型显示 |
    | ++6++ | 开关地面自动生成的装饰物显示（比如说草地面的杂草） |
    | ++9++ | 开关树冠、木头箱、小部分Wall模型显示 |
    | ++0++ | 开关载具模型显示 |
    | ++f5++前提下++ctrl+3++ | 显示AI移动线 |   
    | ++f5++前提下++ctrl+4++ | 显示AI目的地线 |
    ??? quote "F8刷新相关"
        如果在RWR文件夹的根目录下有一个名为reload.txt的文件，则可以使用F8重新加载该文件中每行列出的某些资源。
    !!! warning "原wiki写的是- 分组显示 / 隐藏可视化元素，用于检测各组元素对性能的影响（数字键 1–0）、显示 / 隐藏 AI 调试可视化标记（快捷键 Ctrl + 1–0），因此上面的可能并未列全"


*[debugmode]: 用来开启Debug模式，开启后可以便使用自由视角以及相机mod。
*[no_simulation]: 取消渲染距离，所有东西都会在整张地图上计算并渲染，对性能损耗较大。
*[auto_update_tree_foliage]: 使树叶自动面向相机，防止你用各种角度查看时看到纸片树叶。
*[big_water]: 渲染整片水域，而不是只渲染相机附近的水面。
*[skip_nat_server_usage]: 这个是裸连国内服务器避免境外中转的，不用管。