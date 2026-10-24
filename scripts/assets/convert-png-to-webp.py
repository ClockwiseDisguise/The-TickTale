import os
from PIL import Image

# 要删除的前缀
TARGET_PREFIX = "600px-"
# 转换质量（1-100，建议85）
QUALITY = 85

for file in os.listdir('.'):
    # 只处理 PNG 文件（不区分大小写）
    if file.lower().endswith('.png'):
        # 1. 获取不带扩展名的纯文件名
        base_name = os.path.splitext(file)[0]  # 例如 "240px-icon" 或 "logo"
        
        # 2. 删除前缀（如果存在）
        if base_name.startswith(TARGET_PREFIX):
            new_base = base_name[len(TARGET_PREFIX):]  # 去掉 "240px-"
        else:
            new_base = base_name
            
        # 3. 拼接新的 WebP 文件名
        new_name = new_base + '.webp'
        
        # 【安全机制】检查是否已有同名文件，避免覆盖
        if os.path.exists(new_name):
            print(f"⚠️ 跳过 {file}，因为 {new_name} 已存在")
            continue

        # 4. 转换并保存
        img = Image.open(file)
        img.save(new_name, 'webp', quality=QUALITY)
        print(f"✅ 转换成功：{file} -> {new_name}")