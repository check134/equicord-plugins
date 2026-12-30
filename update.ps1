# 一键更新 Vencord + 汉化/管理器插件
# 用法：把 update.bat 和 update.ps1 放在一起双击 update.bat。
# 支持两种布局，自动探测：
#   1) 脚本所在文件夹下有 Vencord 和 equicord-plugins 两个克隆（推荐，如 D:\VencordZhCN）
#   2) 脚本就在 equicord-plugins 仓库里，Vencord 在上一级文件夹

$ErrorActionPreference = "Stop"
$ScriptDir = $PSScriptRoot
if (-not $ScriptDir) { $ScriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path }

# 补 PATH：pnpm 常装在 %APPDATA%\npm，winget 在 %LOCALAPPDATA%\Microsoft\WindowsApps
foreach ($d in @("$env:APPDATA\npm", "$env:LOCALAPPDATA\Microsoft\WindowsApps")) {
    if ($d -and (Test-Path $d) -and ($env:Path -notlike "*$d*")) {
        $env:Path += ";$d"
    }
}

function Find-Layout {
    # 布局 1：脚本旁有 Vencord\ 和 equicord-plugins\（旧名 vencord-zhcn 也认）
    $v1 = Join-Path $ScriptDir "Vencord"
    foreach ($name in @("equicord-plugins", "vencord-zhcn")) {
        $z1 = Join-Path $ScriptDir $name
        if ((Test-Path (Join-Path $v1 "src\userplugins")) -and (Test-Path (Join-Path $z1 "vencordZhCN"))) {
            return @{ Vencord = $v1; Zh = $z1 }
        }
    }
    # 布局 2：脚本在 equicord-plugins 仓库里，Vencord 在上一级
    $parent = Split-Path -Parent $ScriptDir
    $v2 = Join-Path $parent "Vencord"
    if ((Test-Path (Join-Path $ScriptDir "vencordZhCN")) -and (Test-Path (Join-Path $v2 "src\userplugins"))) {
        return @{ Vencord = $v2; Zh = $ScriptDir }
    }
    return $null
}

function Invoke-Step {
    param([string]$Name, [scriptblock]$Action)
    Write-Host ""
    Write-Host "==> $Name" -ForegroundColor Cyan
    & $Action
    if ($LASTEXITCODE -ne 0) {
        throw "步骤失败：$Name（退出码 $LASTEXITCODE）"
    }
}

try {
    $layout = Find-Layout
    if (-not $layout) {
        Write-Host "没找到 Vencord 和 equicord-plugins 两个文件夹。" -ForegroundColor Red
        Write-Host "请把 update.bat 和 update.ps1 放在这两个文件夹的上一级（例如 D:\VencordZhCN），"
        Write-Host "或者放在 equicord-plugins 文件夹里、且 Vencord 就在它的上一级。"
        Write-Host "当前脚本位置：$ScriptDir"
        exit 1
    }
    $VencordDir = $layout.Vencord
    $ZhDir = $layout.Zh
    Write-Host "Vencord 目录：$VencordDir"
    Write-Host "插件仓库目录：$ZhDir"

    foreach ($cmd in @("git", "node", "pnpm")) {
        if (-not (Get-Command $cmd -ErrorAction SilentlyContinue)) {
            throw "找不到命令 $cmd，请先装好 git、Node.js（>= 22）和 pnpm。"
        }
    }

    Invoke-Step "拉取 Vencord 最新代码" { git -C $VencordDir pull }
    Invoke-Step "拉取插件仓库最新代码" { git -C $ZhDir pull }

    Write-Host ""
    Write-Host "==> 复制插件到 Vencord\src\userplugins" -ForegroundColor Cyan
    foreach ($plugin in @("vencordZhCN", "githubPluginManager")) {
        $src = Join-Path $ZhDir $plugin
        if (-not (Test-Path $src)) {
            Write-Host "跳过 $plugin（仓库里没有）"
            continue
        }
        $dest = Join-Path $VencordDir "src\userplugins\$plugin"
        if (Test-Path $dest) { Remove-Item $dest -Recurse -Force }
        Copy-Item $src $dest -Recurse -Force
        Write-Host "已复制 $plugin"
    }

    Push-Location $VencordDir
    try {
        Invoke-Step "安装依赖 (pnpm install)" { pnpm install }
        Invoke-Step "构建 (pnpm build)" { pnpm build }
        Write-Host ""
        Write-Host "下一步注入到 Discord。注入工具会自动关闭正在运行的 Discord。" -ForegroundColor Yellow
        Invoke-Step "注入 (pnpm inject)" { pnpm inject }
    } finally {
        Pop-Location
    }

    Write-Host ""
    Write-Host "全部完成！重新打开 Discord 即可。插件开关设置会保留，新插件默认关闭，需手动开启。" -ForegroundColor Green
} catch {
    Write-Host ""
    Write-Host "更新失败，已停下：$($_.Exception.Message)" -ForegroundColor Red
    Write-Host "把上面的报错截图发给帮你的人，或者按提示处理后重新双击 update.bat。"
    exit 1
}
