---
nav_label: "準備工作"
title: "準備工作"
icon: "lucide/download"
description: "下載後的配置、與 RWR 地圖文件夾的聯接，以及開啟自由視角。"
# ⚠️ 由 tools/docsgen.py 從 content/prepare/index.zh-hans.md 生成，請勿手改；要改請改 content/ 下的源文件。 （本頁由 zh-hans 版腳本轉換而來，不是另譯）
hide: [navigation]
---

# 準備工作 { #prepare }

<div class="grid cards" markdown>

-   __1 · 安裝地編並熟悉環境__ <span class="badge badge--required">必須</span>

    ---

    解壓完本體後了解一下相關文件夾\~

    [:octicons-arrow-right-24: 跳到這一節](#setup)

-   __2 · 聯接文件夾__ <span class="badge badge--optional">可選</span>

    ---

    使用 CMD 命令讓你的地圖在保存時直接同步到 RWR 的地圖路徑中。

    [:octicons-arrow-right-24: 跳到這一節](#sync)

-   __3 · 開啟 RWR 自由視角__ <span class="badge badge--optional">可選</span>

    ---

    使用 Debug 模式開啟自由視角，讓檢視地圖更方便。

    [:octicons-arrow-right-24: 跳到這一節](#camera-mod)

</div>

## 一、安裝地編並熟悉環境 { #setup }

1. 下載[最新版本地編](../download/index.md#download)後，將文件解壓到你自己喜歡的路徑，推薦使用英文路徑防止出現神秘小問題。

    ![](../../assets/img/001.png)

    /// caption
    
    ///





2. 只看組件文件夾 `assaumbles` 、地圖文件夾 `map` 、模板文件夾 `templates` 這三個就行，別的都和日常使用沒太大關係。

    ![](../../assets/img/581.png)

    /// caption
    
    ///

3. `assaumbles` 文件夾用於存放 `.asmb` 後綴的組件，可在群文件或[組件下載區](../download/index.md#prefabs)獲取，組件在大部分情況下都不受模板限制，可在地編直接擺放。

    ![](../../assets/img/582.png)

    /// caption
    
    ///


4. `map` 文件夾用於存放包含 `.svg` 在內的所有項目工程文件，在最新版本地編中自帶例子文件。<br>這個文件夾中只能包含單張 `.svg` 地圖以及相關配置文件，啟動地編後將直接讀取這個文件夾的內容進行後面的修改工作。

![](../../assets/img/005.png)
{: style="text-align: center;" }

5. `templates` 文件夾用於存放 `.svg` 模板，在最新版本地編中自帶一個普通模式的模板，可在群文件或[模板下載區](../download/index.md#materials)獲取其它模板。<br>RWR 原版地圖一共分為三個模式：普通模式、沙漠模式、雪地模式，用哪個模式就要裝對應的模板，三個模式也分別對應 RWR 中 `vanilla` 、 `vanilla.desert` 、 `vanilla.winter` 這三個不同文件夾，因此在後續文件夾聯接的時候也要注意這點，如果你選擇了雪地模板但是存到了 `vanilla` 文件夾中，那麼地圖將不會被 RWR 正常打開。<br>
當然，你也可以把你地圖文件夾中的 .svg 文件直接複製到 templates 文件夾中充當模板，雖然這個原生模板沒經過人工完善，但仍然可以和你選的地圖較好適配。<br>

    ![](../../assets/img/003.png)


## 二、聯接文件夾 { #sync }

地編與遊戲打開的目錄並不相同，在你保存完地圖後需要將相關文件手動複製粘貼到 RWR 的地圖路徑中才能被 RWR 讀取到。用這個方法就能免去這一步。

1. 按 ++win+r++，輸入 `cmd`，打開命令提示符。

    ![](../../assets/img/006.png)

    /// caption
    Win+R打開運行框，輸入 cmd
    ///

    ![](../../assets/img/007.png)

    /// caption
    打開的 cmd 界面
    ///

2. 輸入下面這條命令：

    ```text
    mklink /J "RWR要創建的地圖文件夾" "地編的文件夾"
    ```

    !!! warning "兩個路徑都要按自己的來"
        每個人的路徑都不一樣，按自己的填。

        第一個路徑所指定的文件夾要保證執行命令之前它未被創建，否則會提示文件夾已存在，進而無法進行聯接。

    ![](../../assets/img/008.png)

    /// caption
    輸入 mklink 命令
    ///

3. 完成後應該是這樣：

    ![](../../assets/img/009.png)

    /// caption
    創建成功
    ///

## 三、開啟 RWR 自由視角 { #camera-mod }

1. 在 Steam 遊戲庫裡右鍵 RWR → 屬性，在**啟動選項**裡填入 debugmode、no_simulation、auto_update_tree_foliage、big_water（ skip_nat_server_usage 與本文無關，但是為方便複製就加到下面了）：

    ```text
    skip_nat_server_usage debugmode no_simulation auto_update_tree_foliage big_water
    ```

    ![](../../assets/img/010.png)

    /// caption
    填入啟動選項
    ///

    !!! warning "添加了 debugmode 後無法加入多人服務器，需刪除 debugmode 代碼再次運行遊戲。"

    ??? quote "其實只加 debugmode 這一條就行"
        加 debugmode 這一條可以正常使用 F4 開啟自由視角了，剩下的啟動項代碼是配置遊戲自帶的相機 mod 的，這個 mod 可以實現擴大渲染範圍/開啟特殊視圖等功能。

2. 打開遊戲，點「開始新的快速比賽模式」，然後點「加載模組」。

    ![](../../assets/img/011.png)

3. 選中 Camera mod。

    ![](../../assets/img/012.png)

    /// caption
    選中 Camera mod
    ///

4. 進入地圖，按 ++f4++ 移動鼠標，看看有沒有反應。

    ![](../../assets/img/013.png)

    /// caption
    進入地圖按 F4
    ///

    ### 相關快捷鍵

    | 按鍵 | 作用 |
    | --- | --- |
    | ++f2++ | 調整陰影渲染 |    
    | ++f3++ | 開關暗角濾鏡，曾被用來拍宣傳片 |
    | ++f4++ | 開關自由視角 |
    | ++f5++ | 開關法線視圖，用來查看碰撞箱|
    | ++f6++ | 在清晨 / 傍晚之間切換 |
    | ++f7++ | 開關 GUI 顯示 |
    | ++f8++ | 重載指定資源數據，說明見下 |
    | ++f9++ | 開關性能與狀態數據表 |
    | ++ctrl+f7++ | 使遊戲獲勝 |
    | ++ctrl+f8++ | 重載全部資源數據 |
    | ++ctrl+f9++ | 開關模型線視圖，用來查看幾何結構 |    
    | ++f4++前提下++1++ | 開關小兵模型顯示 |
    | ++3++ | 開關Mesh、Building、大部分Wall模型顯示 |
    | ++6++ | 開關地面自動生成的裝飾物顯示（比如說草地面的雜草） |
    | ++9++ | 開關樹冠、木頭箱、小部分Wall模型顯示 |
    | ++0++ | 開關載具模型顯示 |
    | ++f5++前提下++ctrl+3++ | 顯示AI移動線 |   
    | ++f5++前提下++ctrl+4++ | 顯示AI目的地線 |
    ??? quote "F8刷新相關"
        如果在RWR文件夾的根目錄下有一個名為reload.txt的文件，則可以使用F8重新加載該文件中每行列出的某些資源。
    !!! warning "原wiki寫的是- 分組顯示 / 隱藏可視化元素，用於檢測各組元素對性能的影響（數字鍵 1–0）、顯示 / 隱藏 AI 調試可視化標記（快捷鍵 Ctrl + 1–0），因此上面的可能並未列全"


*[debugmode]: 用來開啟Debug模式，開啟後可以便使用自由視角以及相機mod。
*[no_simulation]: 取消渲染距離，所有東西都會在整張地圖上計算並渲染，對性能損耗較大。
*[auto_update_tree_foliage]: 使樹葉自動面向相機，防止你用各種角度查看時看到紙片樹葉。
*[big_water]: 渲染整片水域，而不是只渲染相機附近的水面。
*[skip_nat_server_usage]: 這個是裸連國內服務器避免境外中轉的，不用管。