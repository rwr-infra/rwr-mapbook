---
title: "Getting ready"
description: "How to configure the editor once it is downloaded, link it to your RWR map folder, and switch on the free camera."
source_sha256: 0c27bd555cec9347bf3641501694fcb6a22a8e00f1b6a23d0707e22dc00da6f5
translated: 2026-12-29
nav_label: "Getting ready"
icon: lucide/download
# ⚠️ 由 tools/docsgen.py 从 content/prepare/index.en.md 生成，请勿手改；要改请改 content/ 下的源文件。
hide: [navigation]
---

<!--
  译文同步提醒（2026-09-27）：本页已按 content/prepare/index.zh-hans.md 的最新改动重译过一遍，
  改动是这几处，麻烦过一眼英文措辞：
    · 两条 debugmode 提示（!!! warning 与 ??? quote）从「配置地编」第 1 步挪到了
      「开启自由视角」第 1 步；
    · 「开启自由视角」第 1 步那句启动选项重写，页尾补了 5 个启动项缩写（*[debugmode] 等），
      原来的 *[template] / *[RWR] 两个按简中一并去掉了；
    · 004 / 005 / 006 / 007 四张图的图下小字按简中改写；
    · 快捷键表里「碰撞箱」不再带链接；「F5 是同一个键，两回事」那个提示框按简中删掉了。
  之后再改正文，把上面 translated 的日期顺手改掉即可；source_sha256 不用动（它跟的是简中文件）。
-->

# Getting ready { #prepare }

<div class="grid cards" markdown>

-   __1 · Install the editor and get to know the folders__ <span class="badge badge--required">Required</span>

    ---

    After unzipping the editor, take a look at the folders that matter\~

    [:octicons-arrow-right-24: Jump to this section](#setup)

-   __2 · Link the folders__ <span class="badge badge--optional">Optional</span>

    ---

    Use a CMD command to keep your map synced straight to RWR's map path when you save it.

    [:octicons-arrow-right-24: Jump to this section](#sync)

-   __3 · Switch on RWR's free camera__ <span class="badge badge--optional">Optional</span>

    ---

    Turn on the free camera with Debug mode to make inspecting a map easier.

    [:octicons-arrow-right-24: Jump to this section](#camera-mod)

</div>

## 1. Install the editor and get to know the folders { #setup }

1. Download the [latest editor build](../download/index.md#download), then unzip the file to
    whatever path you like — an English-only path is recommended, to avoid mysterious little
    problems.

    ![](../../assets/img/001.png)

    /// caption
    
    ///





2. Only the prefab folder `assaumbles`, the map folder `map` and the template folder
    `templates` matter; everything else has little to do with daily use.

    ![](../../assets/img/581.png)

    /// caption
    
    ///

3. The `assaumbles` folder holds prefabs with the `.asmb` suffix. You can get them from the
    group files or the [prefab download section](../download/index.md#prefabs); in most cases
    a prefab is not tied to a template and can be placed straight in the editor.

    ![](../../assets/img/582.png)

    /// caption
    
    ///


4. The `map` folder holds all the project files, including the `.svg` — the latest editor
    ships with an example file.<br>This folder may only hold one `.svg` map plus the related
    config files; once the editor starts it reads this folder directly for the work that
    follows.

![](../../assets/img/005.png)
{: style="text-align: center;" }

5. The `templates` folder holds `.svg` templates — the latest editor ships with one
    normal-mode template, and other templates are in the group files or the [template download
    section](../download/index.md#materials).<br>RWR's vanilla maps come in three modes:
    normal, desert and winter. Whichever mode you use you have to install the matching
    template, and the three modes correspond to RWR's three folders `vanilla`, `vanilla.desert`
    and `vanilla.winter` — so keep that in mind when you link the folders later: if you pick
    the winter template but save into the `vanilla` folder, RWR will not open the map
    properly.<br>
    Of course, you can also copy the `.svg` file from your map folder straight into the
    `templates` folder to serve as a template; this native template has not been polished by
    hand, but it still matches the map you picked reasonably well.<br>

    ![](../../assets/img/003.png)

## 2. Link the folders { #sync }

The editor and the game do not open the same folder: after you save a map, you have to copy
the relevant files by hand into RWR's map path before RWR can read it. This method saves you
that step.

1. Press ++win+r++, type `cmd`, and open the command prompt.

    ![](../../assets/img/006.png)

    /// caption
    The Win+R run box, type cmd
    ///

    ![](../../assets/img/007.png)

    /// caption
    The cmd window that opens
    ///

2. Type this command:

    ```text
    mklink /J "the map folder you want to create in RWR" "the editor folder"
    ```

    !!! warning "Both paths have to be your own"
        Everybody's paths differ, fill in your own.

        The folder the first path points at must not have been created before you run the
        command; otherwise it reports that the folder already exists and the link cannot be
        made.

    ![](../../assets/img/008.png)

    /// caption
    Type the mklink command
    ///

3. When it is done it should look like this:

    ![](../../assets/img/009.png)

    /// caption
    Created successfully
    ///

## 3. Switch on RWR's free camera { #camera-mod }

1. In your Steam library, right-click RWR → Properties, and under **Launch Options** fill in
    debugmode, no_simulation, auto_update_tree_foliage and big_water (skip_nat_server_usage
    has nothing to do with this page, but it is in the line below so you can copy it in one
    go):

    ```text
    skip_nat_server_usage debugmode no_simulation auto_update_tree_foliage big_water
    ```

    ![](../../assets/img/010.png)

    /// caption
    Fill in the launch options
    ///

    !!! warning "Once debugmode is added you cannot join multiplayer servers — remove the debugmode code and run the game again."

    ??? quote "Adding the debugmode line alone is enough"
        Adding the debugmode line alone already lets you use F4 to switch on the free camera.
        The rest of the launch options configure the game's built-in camera mod, which can
        widen the render range or turn on special views.

2. Open the game, click "Start a new Quick Match mode", then click "Load mods".

    ![](../../assets/img/011.png)

    /// caption
    Start a quick match
    ///

3. Select Camera mod.

    ![](../../assets/img/012.png)

    /// caption
    Select Camera mod
    ///

4. Enter a map, press ++f4++ and move the mouse, and see whether anything responds.

    ![](../../assets/img/013.png)

    /// caption
    Enter a map and press F4
    ///

    ### Key bindings

    | Key | What it does |
    | --- | --- |
    | ++f2++ | adjusts shadow rendering |
    | ++f3++ | toggles the vignette filter, once used for shooting promo footage |
    | ++f4++ | toggles the free camera |
    | ++f5++ | toggles the normal view, for looking at the collision box |
    | ++f6++ | switches between early morning / evening |
    | ++f7++ | toggles the GUI display |
    | ++f8++ | reloads the resources named in reload.txt, see below |
    | ++f9++ | toggles the performance and status table |
    | ++ctrl+f7++ | makes the game win |
    | ++ctrl+f8++ | reloads all resource data |
    | ++ctrl+f9++ | toggles the model wireframe view, for looking at the geometry |
    | ++f4++ → ++1++ | toggles soldier models |
    | ++3++ | toggles Mesh, Building and most Wall models |
    | ++6++ | toggles the decorations the ground spawns by itself (weeds on grass, for example) |
    | ++9++ | toggles tree crowns, wooden crates and a small part of the Wall models |
    | ++0++ | toggles vehicle models |
    | ++f5++ → ++ctrl+3++ | shows the AI movement lines |
    | ++f5++ → ++ctrl+4++ | shows the AI destination lines |
    ??? quote "About reloading with F8"
        If there is a file called reload.txt in the root of the RWR folder, F8 reloads the
        certain resources listed one per line in that file.
    !!! warning "The old wiki says: group show / hide of visual elements, used to check how each group affects performance (number keys 1–0), and show / hide of AI debug visual markers (Ctrl + 1–0) — so the list above may not be complete"

*[debugmode]: turns on Debug mode, which lets you use the free camera and the camera mod
*[no_simulation]: drops the render distance — everything is computed and drawn across the whole map, which costs a lot of performance
*[auto_update_tree_foliage]: makes foliage always face the camera, so you do not see flat cardboard leaves from odd angles
*[big_water]: renders the whole body of water, not just the surface near the camera
*[skip_nat_server_usage]: this one is about connecting straight to domestic servers instead of routing abroad; ignore it
