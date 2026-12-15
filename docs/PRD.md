# Anatwin: Tài liệu Yêu cầu Sản phẩm (PRD)
| Mục | Nội dung |
|---|---|
| Phiên bản | 1.0 (F9, F12 chuyển sang Gemini, cần mạng; đã làm lớp lệnh, giọng nói và hỏi-đáp) |
| Trạng thái | Bản nháp |
| Chủ sở hữu | Tuyen Dam (damtrongtuyen1999@gmail.com) |
| Định hướng trải nghiệm | Công nghệ Y tế Tương lai (Future Medical Tech) |
---
## 1. Tóm tắt
Anatwin biến một ảnh CT bụng có tiêm thuốc cản quang thành bản sao số 3D (Digital Twin) tương tác thời gian thực của gan, khối u và hệ mạch máu quanh nó. Người trình diễn điều khiển mô hình bằng cử chỉ tay qua webcam và giọng nói, thử cắt gan ảo, đặt kim đốt u ảo, và chuyển qua lại giữa góc nhìn phẫu thuật viên và góc nhìn giải thích cho bệnh nhân.

Bản này tập trung vào **trình diễn công nghệ** trên laptop có webcam. Độ hoàn chỉnh sản phẩm, quy trình lâm sàng và pháp lý để sau.

Thay đổi so với bản 0.3: bài toán chuyển từ u não sang **lập kế hoạch cắt u gan**. Lý do và các phương án đã cân nhắc nằm ở mục 2.
## 2. Lựa chọn bài toán lâm sàng
### 2.1 Vì sao bỏ bài toán u não
Một ca u não đầy đủ cần nhiều loại ảnh trên cùng một người (T1c, FLAIR, DWI, TOF, CT) và phải đăng ký ảnh giữa chúng. Không có bộ dữ liệu công khai nào có đủ, và dựng bó sợi từ DWI cần sửa méo EPI. Pipeline dài, nhiều bước dễ sai, khó làm xong một ca mẫu đẹp.
### 2.2 So sánh các phương án vùng ngực, bụng
| Tiêu chí | Gan: cắt u, bảo tồn mạch | Phổi: cắt thùy nội soi | Tim: TAVR, phình động mạch chủ | Chỉnh hình: bắt vít cột sống |
|---|---|---|---|---|
| Ảnh cần có | 1 CT thì tĩnh mạch cửa | 1 CT ngực | 1 CTA có điện tim đồng bộ | 1 CT |
| Tự động phân vùng (TotalSegmentator) | Gan, 8 phân thùy, xương sườn, cột sống, động mạch chủ, tĩnh mạch chủ dưới, tĩnh mạch cửa ngoài gan. Mạch trong gan chỉ có một nhãn chung, không tách tĩnh mạch cửa và tĩnh mạch gan | 5 thùy phổi, khí phế quản, động mạch và tĩnh mạch phổi, từng xương sườn. Gần như đủ hết | 4 buồng tim, cơ tim, động mạch chủ (giấy phép riêng). Vòng van và lỗ động mạch vành phải tự làm | Từng đốt sống, xương chậu, tủy sống, mạch máu lớn |
| Dữ liệu có nhãn sẵn | Có bộ có cả nhãn tĩnh mạch gan, tĩnh mạch cửa và phần gan còn lại theo kế hoạch mổ thật (mục 5.6) | Nhiều bộ có nhãn u. Bộ tốt nhất (NSCLC-Radiomics) cấm dùng thương mại | Ít, hay có giới hạn giấy phép | Nhiều, sạch |
| Khoảnh khắc "wow" | Cắt gan ảo, thấy ngay % gan còn lại và vùng gan mất máu nuôi | Tháo rời 5 thùy phổi, chọn cổng nội soi | Bay xuyên lòng động mạch chủ | Mũi vít tiến gần tủy sống |
| Câu chuyện cho bệnh nhân | Rất rõ: "bỏ phần này, phần còn lại đủ làm việc" | Rõ | Khó giải thích | Ít cảm xúc |
| Tái dùng thiết kế bản 0.3 | Cao: lồng ngực thay hộp sọ, phân thùy gan thay thùy não, kim đốt thay đầu dò, cắt gan thay mở sọ | Cao | Thấp: cần chế độ nội soi ảo mới | Trung bình |

**Quyết định:**
- **Bản trình diễn này làm ca gan.** Câu chuyện mạnh nhất, có dữ liệu với nhãn mạch máu tách sẵn, và tính năng cắt gan ảo cho ra con số có ý nghĩa lâm sàng (thể tích gan còn lại).
- **Ca phổi là ca thứ hai** sau khi ca gan chạy ổn. Hợp đồng dữ liệu (mục 5) viết chung, không gắn cứng với gan, nên ca phổi chỉ cần gói dữ liệu mới và một bộ thiết lập mới. Phân vùng phổi tự động gần như hoàn toàn, nên làm gói dễ hơn ca gan.
- **Tim và chỉnh hình để ngoài phạm vi.** TAVR cần CTA đồng bộ điện tim và chế độ nội soi ảo trong lòng mạch, tức là một sản phẩm khác. Bắt vít chỉnh hình thiếu câu chuyện khối u và mạch máu, và không dùng được Patient Mode.
- **Ca u thận** (KiTS) có thể làm thay ca phổi nếu muốn ở lại vùng bụng. Nhược điểm là TotalSegmentator không tách động mạch và tĩnh mạch thận.

Tên sản phẩm đổi từ "CranioLens" (gắn với hộp sọ) sang **Anatwin** (anatomy + digital twin), không gắn với một cơ quan để dùng tiếp cho ca phổi và các ca sau.
## 3. Định vị
- **Một câu:** "Kéo-thả một ca bệnh, lá gan của người bệnh hiện ra như hologram, và bạn cắt thử nó bằng tay không."
- **Hai góc nhìn:**
  - *Surgeon Mode:* khảo sát khối u, hệ mạch trong gan, phân thùy, thử đường cắt và đường kim đốt.
  - *Patient Mode:* cùng mô hình đó nhưng ánh sáng mềm, chú thích bằng ngôn ngữ đời thường, kể chuyện theo từng bước.
- **Ba lớp tương tác:** chuột/bàn phím, cử chỉ tay không chạm, giọng nói tiếng Anh.
- **Nhãn hiển thị:** "Bản trình diễn công nghệ. Không dùng cho chẩn đoán hoặc lập kế hoạch phẫu thuật."
## 4. Kiến trúc
Phân vùng chạy **offline, ngoài ứng dụng**. Ứng dụng chỉ nhận một gói dữ liệu đã xử lý sẵn (Case Package) và tập trung vào dựng hình và tương tác.
```
┌───────────────────────────────┐        ┌──────────────────────────────────────────┐
│  Pipeline offline (Python/GPU)│        │  Anatwin Web App (laptop trình diễn)     │
│  ──────────────────────────── │        │  ──────────────────────────────────────  │
│  CT thì tĩnh mạch cửa (DICOM) │        │  • Volume rendering CT, MPR              │
│   → NIfTI                     │  Case  │  • Mesh trong suốt, hologram             │
│   → phân vùng gan, u, mạch,   │ ─────► │  • Cắt gan ảo (mesh boolean + voxel)     │
│     xương, cơ quan lân cận    │Package │  • Kim đốt ảo, vùng đốt                  │
│   → đường tâm mạch, cây mạch  │        │  • MediaPipe (Web Worker)                │
│   → vùng cấp máu, khoảng cách │        │  • Giọng nói + LLM gọi hàm               │
│   → mesh, số đo, văn bản      │        │                                          │
└───────────────────────────────┘        └──────────────────────────────────────────┘
```
Một ca chỉ cần **một ảnh CT duy nhất**, nên mọi nhãn tự cùng hệ tọa độ, không cần đăng ký ảnh. Nếu dùng thêm thì động mạch để dựng động mạch gan thì phải đăng ký đàn hồi (deformable) giữa hai thì, vì mỗi lần nín thở gan nằm hơi khác nhau. Việc này để tùy chọn.

**Lõi dựng hình.** Bản 0.3 chọn NiiVue vì cần bó sợi và volume MRI. Ca gan dồn trọng tâm vào mesh: nhiều lớp mesh trong suốt lồng nhau, tháo rời từng mảnh, cắt mesh. Đề xuất:
- **Three.js** cho khung 3D chính: ma trận biến đổi riêng cho từng mesh (cần cho F7), shader tùy biến, và kiểm soát được thứ tự vẽ vật thể trong suốt.
- **NiiVue** cho các khung MPR 2D và volume rendering CT, đồng bộ con trỏ với khung 3D.
- Cần làm thử nghiệm nhỏ trong tuần đầu: hiển thị gan trong suốt chứa cây mạch và khối u, cùng xương sườn, ở 60 FPS. Nếu NiiVue làm được hết thì giữ một thư viện.

**Vật thể trong suốt lồng nhau** (u trong phân thùy, trong gan, trong lồng ngực) là rủi ro kỹ thuật lớn nhất về hình ảnh. Sắp xếp theo từng mesh không đủ khi các mesh lồng nhau. Cần dùng weighted blended OIT hoặc depth peeling, hoặc vẽ nhu mô gan chỉ bằng viền fresnel (không ghi độ sâu) để tránh lỗi thứ tự.
## 5. Case Package: hợp đồng dữ liệu đầu vào
Case Package là một thư mục (hoặc tệp `.zip`) người dùng kéo-thả vào ứng dụng. Mọi tệp **cùng hệ tọa độ thế giới RAS, đơn vị mm**, lấy theo ảnh CT tham chiếu. Lưu ý: DICOM dùng hệ LPS. Khi chuyển sang NIfTI và xuất mesh phải đổi về RAS thống nhất.

Hợp đồng không gắn với một cơ quan. Mỗi cấu trúc khai báo `group` và `role`, ứng dụng dựa vào đó để biết cấu trúc nào là cơ quan đích, khối u, mạch nguy cơ, mốc xương.
### 5.1 Cấu trúc thư mục
```
case-liver-01/
├── manifest.json              # Bắt buộc
├── volumes/
│   ├── ct_pv.nii.gz           # CT thì tĩnh mạch cửa, int16 HU. Ảnh tham chiếu
│   └── ct_art.nii.gz          # tùy chọn. Thì động mạch, đã đăng ký về ct_pv
├── labels/
│   ├── anatomy.nii.gz         # uint8. Nhãn cho lát cắt 2D và tính thể tích
│   ├── liver_segments.nii.gz  # uint8. Phân thùy Couinaud 1–8
│   ├── planned_remnant.nii.gz # tùy chọn. uint8, 1 = gan còn lại theo kế hoạch mổ thật. Tệp riêng vì chồng lên nhãn gan
│   └── territories/           # tùy chọn. Vùng cấp máu / dẫn lưu theo từng nhánh mạch
│       ├── portal.nii.gz      # uint16, giá trị = id nhánh tĩnh mạch cửa, 0 = ngoài gan
│       └── hepatic.nii.gz     # uint16, giá trị = id nhánh tĩnh mạch gan, 0 = ngoài gan
├── meshes/
│   ├── body.mz3               # da, đã xóa vùng mặt nếu có
│   ├── bones/                 # từng xương riêng để tháo rời (F7)
│   │   ├── rib_l_01.mz3 … rib_l_12.mz3, rib_r_01.mz3 … rib_r_12.mz3
│   │   ├── sternum.mz3
│   │   ├── costal_cartilages.mz3
│   │   └── vertebrae_t10.mz3 …
│   ├── organs/                # cơ quan lân cận, mặc định mờ
│   │   ├── gallbladder.mz3, stomach.mz3, kidney_r.mz3, spleen.mz3, lung_lower_r.mz3 …
│   ├── liver.mz3              # phải kín (watertight) để cắt
│   ├── liver_segments/
│   │   ├── s1.mz3 … s8.mz3
│   ├── plan/
│   │   └── liver_remnant.mz3  # tùy chọn. Bóng mờ phương án mổ thật (F3)
│   ├── tumors/
│   │   ├── tumor_01.mz3 …
│   └── vessels/
│       ├── portal_vein.mz3
│       ├── hepatic_veins.mz3
│       ├── ivc.mz3
│       ├── aorta.mz3
│       └── hepatic_artery.mz3 # tùy chọn, cần thì động mạch
├── vessels/                   # đường tâm và cây mạch
│   ├── portal_vein.graph.json
│   └── hepatic_veins.graph.json
├── distance/                  # bản đồ khoảng cách, uint8, bước 0,1 mm, cắt ở 25,5 mm
│   ├── portal_vein.nii.gz
│   ├── hepatic_veins.nii.gz
│   ├── ivc.nii.gz
│   └── tumors.nii.gz
├── mobile/                    # tùy chọn. Cho trang xem trên điện thoại (F10)
│   └── scene.glb              # glTF, nén Meshopt + lượng tử hóa
└── narrative/
    ├── summary.vi.md
    ├── summary.en.md
    └── qa.json
```
Định dạng mesh: MZ3, GIfTI, OBJ, STL hoặc PLY. Không dùng Draco cho ứng dụng chính: gói mở từ ổ đĩa nên lợi ích nén không đáng kể, mà bước giải nén tốn CPU, và nén có mất mát có thể làm hỏng mesh kín dùng để cắt.
### 5.2 Quy định kích thước và chất lượng
| Mục | Quy định |
|---|---|
| CT | int16, cắt sát vùng từ vòm hoành tới cực dưới thận. Độ dày lát ≤ 1,5 mm để mạch nhỏ liền mạch |
| Nhãn | uint8 (uint16 cho `territories`) |
| Bản đồ khoảng cách | uint8, bước 0,1 mm. Độ phân giải có thể bằng một nửa ảnh CT |
| Mesh cơ quan đích, mạch máu | 50.000–200.000 tam giác mỗi cấu trúc |
| Mesh xương, phân thùy, cơ quan lân cận | 5.000–30.000 tam giác mỗi mảnh |
| Tổng tam giác hiển thị cùng lúc | ≤ 2 triệu |
| Tệp `.zip` | Các tệp đã nén gzip (`.nii.gz`, `.mz3`) đặt ở chế độ store, không nén lại |
| Tổng dung lượng gói | ≤ 200 MB |
### 5.3 Cây mạch (`vessels/*.graph.json`)
Ứng dụng cần cây mạch cho ba việc: hiệu ứng dòng chảy (F1), cảnh báo khi đường cắt đi qua một nhánh (F3), và tìm vùng gan mất máu nuôi khi cắt nhánh đó.
```json
{
  "vessel": "portal_vein",
  "flow": "towards_leaves",
  "nodes": [ { "id": 0, "p": [12.1, -40.2, 88.0], "r": 7.5 }, { "id": 1, "p": [18.4, -38.9, 92.3], "r": 6.9 } ],
  "branches": [
    { "id": 12, "parent": 3, "nodes": [0, 1, 7, 9], "name": { "vi": "Nhánh phân thùy 7", "en": "Segment 7 branch" } }
  ]
}
```
- `p` là tọa độ RAS (mm), `r` là bán kính (mm).
- `flow`: `towards_leaves` (tĩnh mạch cửa, động mạch: máu chảy từ gốc ra ngọn) hoặc `towards_root` (tĩnh mạch gan: máu chảy từ ngọn về tĩnh mạch chủ dưới).
- `id` nhánh bắt đầu từ 1 và trùng với giá trị trong `labels/territories/*.nii.gz`. Giá trị 0 trong tệp vùng là voxel ngoài gan. Ứng dụng hiện chỉ dùng id ≤ 255.
- Nút đầu của một nhánh con là nút chỗ chia nhánh, dùng chung với nhánh cha.
- Trường tùy chọn của mỗi nhánh: `generation` (bậc tính từ gốc), `length_mm`, `meanRadius_mm`. Ứng dụng dùng `meanRadius_mm` cho ngưỡng cảnh báo bán kính.
- Một cây có thể có nhiều gốc (`parent: null`) khi nhãn mạch bị đứt đoạn.
### 5.4 manifest.json
```json
{
  "caseId": "demo-liver-01",
  "procedure": "liver_resection",
  "title": { "vi": "Di căn gan từ ung thư đại trực tràng, hạ phân thùy 7", "en": "Colorectal liver metastasis, segment 7" },
  "reference": "volumes/ct_pv.nii.gz",
  "volumes": [ { "id": "ct_pv", "file": "volumes/ct_pv.nii.gz", "label": "CT portal venous", "window": [-160, 240] } ],
  "targetOrgan": "liver",
  "structures": [
    {
      "id": "liver", "group": "organ", "role": "target",
      "name": { "vi": "Gan", "en": "Liver" },
      "plainName": { "vi": "Lá gan", "en": "Your liver" },
      "mesh": "meshes/liver.mz3", "label": { "file": "labels/anatomy.nii.gz", "value": 1 },
      "color": "#B45309", "centroid": [40.2, -12.8, 95.1], "bbox": [[-10, -80, 50], [95, 40, 140]]
    },
    {
      "id": "s7", "group": "liver_segment", "role": "target_part",
      "name": { "vi": "Hạ phân thùy 7", "en": "Segment VII" },
      "plainName": { "vi": "Phần gan phía sau bên phải, trên cao", "en": "Upper back part of the right liver" },
      "mesh": "meshes/liver_segments/s7.mz3", "label": { "file": "labels/liver_segments.nii.gz", "value": 7 },
      "explode": { "stage": 4, "distance_mm": 30 }
    },
    {
      "id": "tumor_01", "group": "tumor", "role": "lesion",
      "name": { "vi": "Khối u 1", "en": "Lesion 1" },
      "plainName": { "vi": "Khối u", "en": "The tumor" },
      "mesh": "meshes/tumors/tumor_01.mz3", "label": { "file": "labels/anatomy.nii.gz", "value": 10 },
      "color": "#FACC15"
    },
    {
      "id": "hepatic_veins", "group": "vein", "role": "risk",
      "name": { "vi": "Tĩnh mạch gan", "en": "Hepatic veins" },
      "aliases": ["hepatic vein", "right hepatic vein", "tĩnh mạch gan phải"],
      "plainName": { "vi": "Các mạch đưa máu từ gan về tim", "en": "Vessels draining blood from the liver" },
      "mesh": "meshes/vessels/hepatic_veins.mz3", "graph": "vessels/hepatic_veins.graph.json",
      "distanceMap": "distance/hepatic_veins.nii.gz", "color": "#2563EB"
    },
    {
      "id": "rib_r_09", "group": "bone", "role": "landmark",
      "name": { "vi": "Xương sườn 9 phải", "en": "Right 9th rib" },
      "mesh": "meshes/bones/rib_r_09.mz3", "color": "#E7E5E4",
      "explode": { "stage": 2, "direction": [0.9, 0.2, 0.1], "distance_mm": 60, "spin_deg": 8 }
    }
  ],
  "metrics": {
    "liver_volume_ml": 1612,
    "tumors": [ { "id": "tumor_01", "volume_ml": 18.4, "maxDiameter_mm": [36, 31, 29], "segments": ["s7"] } ],
    "plannedRemnant": { "label": { "file": "labels/planned_remnant.nii.gz", "value": 1 }, "mesh": "meshes/plan/liver_remnant.mz3", "volume_ml": 1280, "percent": 81 }
  },
  "thresholds": { "minRemnantPercent": 30, "resectionMargin_mm": 10, "ablationMargin_mm": 5, "heatSinkVesselRadius_mm": 1.5 },
  "uncertaintyZones": [ { "structure": "s7", "note": { "vi": "Ranh giới phân thùy do AI ước lượng", "en": "Segment borders are AI-estimated" } } ],
  "presets": [
    { "id": "plan_actual", "kind": "resection", "source": "plannedRemnant" },
    { "id": "ablation_a", "kind": "needle", "entry": [118, -20, 82], "target": [60, 15, 110], "zone_mm": [40, 30, 30] }
  ],
  "narrative": { "summary": { "vi": "narrative/summary.vi.md", "en": "narrative/summary.en.md" }, "qa": "narrative/qa.json" }
}
```
- `group`: `organ`, `liver_segment`, `tumor`, `artery`, `vein`, `bone`, `context_organ`, `skin`. Dùng cho bộ lọc lớp, màu mặc định và quãng bay mặc định khi tháo rời.
- `role`: `target` (cơ quan đích), `target_part`, `lesion`, `risk` (cấu trúc cần cảnh báo khoảng cách), `landmark` (mốc định vị), `context`.
- `centroid` và `bbox` tính sẵn để ứng dụng không phải duyệt đỉnh lúc nạp.
- `labels.anatomy.values`: bảng giá trị → id cấu trúc của `anatomy.nii.gz`. Giá trị do pipeline tự đặt, ứng dụng không giả định giá trị cố định. Khi các nhãn chồng nhau, voxel lấy nhãn ưu tiên cao hơn theo thứ tự: khối u, mạch trong gan, gan, mạch lớn, xương, cơ quan lân cận.
- `labels.territories`: đường dẫn tới `portal` và `hepatic`.
- `volume_ml` và `source` của mỗi cấu trúc là tùy chọn. `source` ghi nguồn nhãn (dataset hay AI) để hiện trong thẻ thông tin.
- `attribution`: tên bộ dữ liệu, giấy phép, DOI, mô hình phân vùng. Hiện ở bảng bên trái.
- `plannedRemnant`: tùy chọn. Phần gan còn lại theo kế hoạch mổ thật nếu bộ dữ liệu có (mục 5.6). Ứng dụng hiện nó như một phương án để so với đường cắt người dùng vẽ.
- `thresholds`: ngưỡng mặc định, chỉnh được trong ứng dụng. Giá trị trên là mức tham khảo thường gặp trong y văn, không phải khuyến cáo lâm sàng.
### 5.5 Hành vi khi nạp gói
- Kiểm tra `manifest.json`, báo rõ tệp nào thiếu hoặc lỗi.
- Tệp tùy chọn vắng mặt thì tính năng liên quan tự ẩn hoặc chuyển sang chế độ đơn giản hơn. Ví dụ không có `territories/` thì cắt gan ảo chỉ cảnh báo theo đường kính mạch, không tô vùng mất máu nuôi.
- Hiển thị có dàn dựng (mục 6, cảnh 1), không hiện tất cả cùng lúc.
- Ca mẫu đóng gói sẵn trong ứng dụng để demo không cần mạng.
### 5.6 Nguồn dữ liệu
Các thông tin dưới đây đã kiểm tra qua API của TCIA và trang của từng bộ dữ liệu.

| Bộ dữ liệu | Nội dung | Giấy phép | Dùng cho |
|---|---|---|---|
| **Colorectal-Liver-Metastases** (TCIA) [HF](https://huggingface.co/datasets/MedOtter/Colorectal-Liver_Metastases) | 197 ca CT bụng trước mổ. Nhãn: gan, phần gan còn lại theo kế hoạch mổ (Liver Remnant), tĩnh mạch gan, tĩnh mạch cửa, từng khối u | CC BY 4.0 | **Ca mẫu chính.** Có sẵn nhãn tách tĩnh mạch gan và tĩnh mạch cửa, việc TotalSegmentator không làm được |
| **HCC-TACE-Seg** (TCIA) | 105 ca ung thư tế bào gan, CT nhiều thì (trước tiêm, động mạch, tĩnh mạch cửa). Nhãn: gan, khối u, tĩnh mạch cửa, động mạch chủ bụng | CC BY 4.0 | Ca dự phòng, hoặc ca có động mạch gan từ thì động mạch |
| **MSD Task08 Hepatic Vessel** | 443 ca CT, nhãn mạch trong gan (chung một nhãn) và u | CC BY-SA 4.0 | Thử nghiệm. Giấy phép buộc dữ liệu sinh ra cũng phải dùng CC BY-SA |
| **C4KC-KiTS** (TCIA) | 210 ca CT u thận có nhãn | CC BY 3.0 | Nếu làm ca thận. Bản KiTS23 dùng CC BY-NC-SA, cấm thương mại |
| **LIDC-IDRI** (TCIA) | 1.010 ca CT ngực có nốt phổi | CC BY 3.0 | Ca phổi (giai đoạn 2) |
| NSCLC-Radiomics (TCIA) | 422 ca CT u phổi có đường viền u | CC BY-NC 3.0 | Chỉ dùng nếu sản phẩm không thương mại |

Ca mẫu được đóng gói vào ứng dụng và hiện công khai qua mã QR, nên chỉ dùng dữ liệu có giấy phép cho phép phát lại. Cần ghi nguồn trong màn hình giới thiệu.
### 5.7 Pipeline offline gợi ý
| Bước | Công cụ |
|---|---|
| DICOM → NIfTI | dcm2niix cho CT. DICOM SEG → NIfTI bằng dcmqi hoặc highdicom, kiểm tra SEG tham chiếu đúng series CT |
| Gan, xương sườn từng cái, xương ức, sụn sườn, đốt sống, động mạch chủ, tĩnh mạch chủ dưới, tĩnh mạch cửa ngoài gan, cơ quan lân cận | TotalSegmentator tác vụ `total` |
| Phân thùy Couinaud | TotalSegmentator tác vụ `liver_segments`. Mô hình này huấn luyện trên tập nhỏ, cần xem lại bằng mắt |
| Mạch trong gan | Lấy từ nhãn của bộ dữ liệu nếu có. Không có thì dùng `liver_vessels` của TotalSegmentator (một nhãn chung), rồi tách thành hai cây: phần nối với tĩnh mạch cửa ngoài gan là tĩnh mạch cửa, phần nối với tĩnh mạch chủ dưới là tĩnh mạch gan. Chỗ hai cây chạm nhau phải sửa tay trong 3D Slicer |
| Đường tâm và cây mạch | VMTK, hoặc skeletonize (scikit-image) rồi dựng đồ thị, bán kính lấy từ bản đồ khoảng cách |
| Vùng cấp máu | Gán mỗi voxel gan cho nhánh mạch gần nhất (Voronoi theo đường tâm), ghi id nhánh vào `territories/*.nii.gz` |
| Bản đồ khoảng cách | Euclidean distance transform (scipy, SimpleITK) |
| Mesh | Marching cubes (VTK, nii2mesh), làm mượt Taubin, giản lược. Kiểm tra mesh gan kín bằng manifold-3d |
| Mesh cho điện thoại | gltfpack (`-cc` Meshopt), đổi trục RAS mm sang glTF (Y hướng lên, đơn vị mét) |
| Tóm tắt cho bệnh nhân | LLM viết nháp, người đọc duyệt lại |

Một ca mẫu chỉ làm một lần, nên dành thời gian dọn tay cây mạch trong 3D Slicer. Cây mạch đẹp quyết định phần lớn ấn tượng thị giác.
## 6. Kịch bản trình diễn
Buổi demo khoảng 6 phút. Mỗi cảnh có một khoảnh khắc gây ấn tượng.
| Cảnh | Diễn biến | Khoảnh khắc gây ấn tượng |
|---|---|---|
| 1. Thức tỉnh | Kéo thư mục ca bệnh vào màn hình đen. Các lớp hiện dần theo đường quét: da, lồng ngực, gan dạng thủy tinh, khối u phát sáng bên trong, cuối cùng cây mạch "mọc" từ gốc ra ngọn với hạt sáng chảy theo | Mô hình được quét thành hình trong khoảng 4 giây |
| 2. Bàn tay | Nắm hai tay, giao diện báo "Đang điều khiển". Pinch để xoay, hai tay pinch để phóng to | Điều khiển 3D bằng tay không, mượt 60 FPS |
| 3. Nhìn xuyên | Nói: "Hide the ribs and focus on the hepatic veins." Lồng ngực tan thành hạt, camera bay tới khối u, các tĩnh mạch gan quanh u sáng lên kèm số mm | Câu nói tự nhiên thành hành động |
| 4. Tháo rời | Hai bàn tay mở kéo ra. Xương sườn xòe ra như cánh quạt, xương ức nhấc lên, gan tách thành 8 phân thùy, cây tĩnh mạch cửa và tĩnh mạch gan nhấc lên lơ lửng. Khối u ở lại giữa khung hình trong phân thùy của nó. Khép tay, mọi thứ khớp về | Bản vẽ tháo rời như động cơ, nhưng là lá gan thật của người bệnh |
| 5. Cắt gan | Duỗi thẳng bàn tay thành "dao", lướt qua gan. Mặt cắt chạy theo tay, phần gan bị bỏ tô đỏ, số "% gan còn lại" đếm theo thời gian thực. Đường cắt chạm nhánh tĩnh mạch gan, vùng gan phía sau nhánh đó chuyển sang màu tím "mất dẫn lưu". Nắm tay để chốt. Gọi phương án mổ thật để so | Thấy ngay hậu quả của một đường cắt |
| 6. Kim đốt | Đặt kim đốt u đi qua khe liên sườn. Vùng đốt hình bầu dục nở ra bao lấy khối u. Phần u chưa được phủ đủ biên an toàn nhấp nháy đỏ, mạch máu lớn gần vùng đốt hiện cảnh báo "tản nhiệt" | Hai cách điều trị trên cùng một mô hình |
| 7. Bệnh nhân | Mở menu bằng chữ V, chọn Patient Mode. Ánh sáng dịu lại. Hỏi: "How much of my liver will be left?" Mô hình tô phần gan còn lại màu xanh dịu, so với hình minh họa lá gan đầy đủ | Cùng một dữ liệu, hai cách kể |
| 8. Mang về nhà | Bấm chia sẻ, hiện mã QR. Quét bằng điện thoại, mô hình mở trên điện thoại | Mô hình đi theo người bệnh |

Chế độ **Demo tự chạy**: phát lại toàn bộ kịch bản tự động (camera, lớp, chú thích) để chiếu ở gian hàng khi không có người điều khiển.
## 7. Tính năng
### 7.1 Dựng hình và Surgeon Mode
#### F1. Dựng hình hologram và chế độ xuyên thấu
- Volume rendering CT có chiếu sáng, kèm thiết lập sẵn hàm truyền: "Xương", "Mạch có thuốc", "Mô mềm".
- Mesh cho các cấu trúc đã phân vùng. Thanh trượt độ trong suốt riêng cho từng nhóm: da, xương, gan, phân thùy, u, tĩnh mạch cửa, tĩnh mạch gan, động mạch, cơ quan lân cận.
- **Gan dạng thủy tinh:** nhu mô gan vẽ bằng viền fresnel và độ hấp thụ theo bề dày, để cây mạch và khối u bên trong luôn nhìn rõ.
- Chế độ **Hologram** cho xương và da: viền phát sáng theo góc nhìn, đường quét sáng chạy chậm qua mô hình.
- **Dòng chảy:** hạt sáng chạy dọc đường tâm mạch theo trường `flow` của cây mạch. Tĩnh mạch cửa chảy vào gan, tĩnh mạch gan chảy về tĩnh mạch chủ dưới.
- **Nhịp đập** nhẹ trên khối u.
- Mặt phẳng cắt kéo bằng chuột hoặc cử chỉ "dao cắt" (G10), mặt cắt hiện ảnh CT thật.
- Thiết lập sẵn: "Toàn cảnh", "Gan và mạch", "U và tĩnh mạch gan", "Phân thùy".
#### F2. Đồng bộ 3 mặt cắt (MPR)
- Bố cục 4 khung: Axial, Sagittal, Coronal và 3D, đồng bộ tâm cắt.
  - Một canvas NiiVue vẽ 3 lát cắt theo bố cục tùy chỉnh. Khung 3D (Three.js) nằm ở góc trên bên phải. Ảnh CT chỉ nạp khi mở 4 khung lần đầu.
  - Lát cắt theo quy ước X quang: bên phải bệnh nhân nằm bên trái màn hình.
  - Click trên lát cắt: dấu thập hiện ở vị trí tương ứng trong khung 3D. Click một cấu trúc trong 3D: cả 3 lát cắt nhảy tới điểm vừa click.
  - Khi đang cắt gan, mặt cắt hiện thành đường cyan trên lát cắt. Khối u hiện viền vàng.
  - Thao tác chuột: click để dời con trỏ, Shift+kéo để đo, kéo chuột phải để chỉnh cửa sổ HU, kéo chuột giữa để dời khung. Có 3 cửa sổ sẵn: gan, mô mềm, xương.
- Lớp nhãn phủ màu trên lát cắt 2D. Cửa sổ HU chỉnh được, mặc định cửa sổ gan.
- Nhãn hướng (R/L, A/P, S/I) luôn hiển thị. "Trái/phải" là của bệnh nhân.
- Thước đo khoảng cách cơ bản.
#### F3. Cắt gan ảo (Virtual Resection)
Thay cho tính năng mở sọ ảo của bản 0.3.
- **Mặt cắt:** bắt đầu là một mặt phẳng, kéo chỉnh bằng chuột hoặc cử chỉ G10. Bật chế độ "mặt cong" thì mặt phẳng có lưới 3×3 điểm điều khiển kéo được, để đi vòng quanh khối u như đường cắt thật.
  - Mặt cong là mặt chiều cao z = h(u, v) trong hệ tọa độ của mặt phẳng gốc, nội suy bậc hai qua 9 điểm điều khiển ở u, v ∈ {−S, 0, S}. Ngoài lưới, (u, v) bị kẹp về biên nên mặt cong phẳng ra. Cùng một công thức chạy trong shader, Web Worker đếm thể tích, phép kiểm tra cây mạch và mesh boolean.
  - Mỗi điểm điều khiển chỉ kéo theo pháp tuyến của mặt phẳng gốc. Cả mặt cong vẫn dời và nghiêng được bằng gizmo.
- **Phần bỏ đi** là phía chứa khối u, tô đỏ bán trong suốt. Phần còn lại tô xanh dịu.
- **Số liệu thời gian thực** (cập nhật ≤ 100 ms khi kéo mặt cắt):
  - Thể tích phần bỏ đi và phần còn lại (ml), tính bằng cách đếm voxel gan ở mỗi phía mặt cắt, chạy trong Web Worker hoặc compute shader.
  - **% gan còn lại** so với gan không tính u. Dưới `minRemnantPercent` thì chuyển sang màu Crimson kèm chữ "Gan còn lại thấp".
  - **Biên an toàn:** khoảng cách nhỏ nhất từ mặt cắt tới rìa khối u (tra `distance/tumors.nii.gz`). Dưới `resectionMargin_mm` thì Amber, mặt cắt đi qua u thì Crimson.
- **Cảnh báo mạch máu:** tìm các nhánh trong cây mạch mà mặt cắt đi qua.
  - Nhánh tĩnh mạch cửa bị cắt: mọi vùng cấp máu của nhánh đó và các nhánh con, nằm ở phía còn lại, tô màu "mất máu nuôi" và cộng thể tích.
  - Nhánh tĩnh mạch gan bị cắt: vùng dẫn lưu của nhánh đó ở phía còn lại tô màu "mất dẫn lưu".
  - % gan còn lại "có chức năng" trừ đi các vùng này, hiện cạnh % gan còn lại theo thể tích.
  - Không có `territories/` thì chỉ liệt kê các nhánh bị cắt có bán kính ≥ 1,5 mm.
  - Quy tắc mất cấp máu / dẫn lưu: một nhánh bị mất nếu nhánh cha bị mất, nếu mặt cắt đi qua nhánh cha ở điểm nằm trong gan, hoặc nếu điểm đầu nhánh nằm trong phần gan bỏ đi. Bản thân nhánh bị cắt vẫn giữ vùng của nó, vì đoạn phía gốc còn nối với thân mạch. Nhánh bị cắt hai lần (ra rồi vào lại phần còn lại) bị tính thiếu phần vào lại.
- **Gợi ý mặt cắt** (nút "Suggest cut", tự chạy khi bắt đầu): ứng dụng thử khoảng 400 hướng mặt phẳng, mỗi hướng đặt cách rìa u đúng `resectionMargin_mm`, và chọn hướng giữ lại nhiều gan có chức năng nhất. Ở chế độ mặt cong, 5 hướng tốt nhất được uốn thành hình lòng chảo quanh u với nhiều độ sâu và độ rộng (150 phương án), rồi chọn phương án tốt nhất theo cùng tiêu chí.
- **So sánh phương án:** nạp phương án mổ thật từ `plannedRemnant` dưới dạng bóng mờ, hiện chênh lệch thể tích. Lưu được tối đa 3 phương án của người dùng và chuyển qua lại.
- **Hoạt cảnh chốt:** khi chốt đường cắt, mesh gan được cắt bằng mesh boolean (manifold-3d, WebAssembly). Phần bỏ đi nhấc ra và xoay chậm bên cạnh, mép cắt phát sáng.
  - Khối cắt là một khối kín dựng từ mặt cong, kéo dài về phía khối u. Phần bỏ đi = gan ∩ khối cắt, phần còn lại = gan − khối cắt.
  - Mặt cắt mới và mép cắt lấy chính xác từ nguồn gốc tam giác mà manifold-3d trả về, không ước lượng bằng khoảng cách tới mặt cắt.
  - Khối u nằm trong phần bỏ đi đi theo mảnh được nhấc ra. Bấm "Edit cut again" để trả về trạng thái chỉnh.
#### F4. Kim đốt ảo (Ablation Needle)
Thay cho đầu dò ảo của bản 0.3.
- Đặt kim bằng 2 điểm: điểm vào trên da và điểm đích (mặc định là tâm khối u), kéo chỉnh được bằng chuột. Nạp được vị trí từ `presets`.
- **Đường kim:**
  - Cảnh báo nếu đường kim đi qua xương sườn (dò tia với mesh xương), phổi, túi mật, đại tràng hoặc dạ dày.
  - Khoảng cách nhỏ nhất từ đường kim tới mạch nguy cơ tra từ bản đồ khoảng cách, màu theo bảng dưới.
  - Gợi ý điểm vào: tô sáng các vùng da có đường thẳng tới tâm u không vướng xương, như một "cửa sổ" giữa các xương sườn.
- **Vùng đốt:** khối bầu dục quanh đầu kim, kích thước chọn sẵn hoặc nhập tay (`zone_mm`).
  - Phần khối u cộng biên `ablationMargin_mm` chưa được phủ thì nhấp nháy, kèm % thể tích được phủ.
  - Mạch có bán kính ≥ `heatSinkVesselRadius_mm` nằm trong hoặc sát vùng đốt hiện cảnh báo "tản nhiệt": dòng máu có thể làm vùng đốt nhỏ hơn dự kiến ở phía đó.

**Quy tắc tính (bản 0.9):**
- Đường kim là đoạn thẳng từ điểm vào tới đầu kim, lấy mẫu mỗi 0,5 mm trên `anatomy.nii.gz` và các bản đồ khoảng cách.
- Cấu trúc kim không được đi qua: mọi xương, mọi cơ quan lân cận (`context_organ`, gồm phổi, túi mật, dạ dày, đại tràng, ruột, thận, lách, tim…), động mạch và mạch lớn không có cây mạch (tĩnh mạch chủ dưới). Danh sách này rộng hơn PRD bản trước, vì đi qua thận hay lách cũng là đường kim không chấp nhận được.
- Khoảng cách tới mạch nguy cơ lấy từ bản đồ khoảng cách (cắt ở 25,5 mm). Danh sách cấu trúc gần nhất dùng đỉnh mesh.
- Vùng đốt là khối bầu dục có tâm ở đầu kim, trục dài theo hướng kim. `zone_mm` = [dài, rộng, rộng]. Cỡ sẵn: 30×20, 40×30, 50×40 mm, hoặc nhập tay.
- Phần được phủ tính trên voxel: u cộng biên = voxel có giá trị trong `distance/tumors.nii.gz` ≤ `ablationMargin_mm`.
- Tản nhiệt: nút cây mạch có bán kính ≥ `heatSinkVesselRadius_mm` nằm trong vùng đốt hoặc cách vùng đốt ≤ 5 mm (tính cả bán kính mạch), cộng mạch lớn không có cây mạch có đỉnh mesh trong khoảng đó.
- Cửa sổ da: đỉnh mesh da có đường thẳng tới đích không đi qua các cấu trúc cấm ở trên. Bỏ da mặt sau lưng (pháp tuyến hướng ra sau), vì bệnh nhân nằm ngửa.
- Gợi ý điểm vào: trong các cửa sổ, chọn đường xa mạch nguy cơ nhất (theo bậc 0,5 mm, tối đa 5 mm), rồi ngắn nhất. Chưa tính khoảng cách tới xương: ở ca mẫu, đường gợi ý cách sụn sườn 1,6 mm.

| Mức | Ngưỡng mặc định | Màu |
|---|---|---|
| An toàn | ≥ 5 mm | Cyan |
| Cận kề | 2 đến < 5 mm | Amber |
| Nguy hiểm | < 2 mm hoặc giao cắt | Crimson |

- Danh sách cấu trúc gần nhất xếp theo khoảng cách. Chọn một dòng để camera bay tới.
#### F5. Phân thùy và vùng bất định
- Bật lớp phân thùy Couinaud: 8 màu dịu, số phân thùy nổi trên từng phần.
- Chọn một phân thùy để xem thể tích và các nhánh mạch nuôi nó.
- Vùng ghi trong `uncertaintyZones` phủ lớp sương mờ chuyển động chậm kèm chú thích, ví dụ ranh giới phân thùy do AI ước lượng.
#### F6. Bảng số liệu
- Thẻ kính mờ hiển thị: thể tích gan, thể tích và đường kính từng khối u, phân thùy chứa u, và số liệu của phương án cắt hoặc kim đốt đang chọn.
- Số liệu đếm lên khi thẻ xuất hiện.
#### F7. Chế độ tháo rời (Exploded View)
Mô hình tách thành các cụm cấu trúc bay ra xa nhau như bản vẽ tháo rời của một động cơ.

**Trình tự tách theo đợt** (mỗi đợt bắt đầu khi đợt trước đi được khoảng 40%, tổng khoảng 3 giây):
| Đợt | Cụm | Cách tách |
|---|---|---|
| 0 | Camera | Lùi nhẹ 150 ms lấy đà, rồi tiến về tâm khối u |
| 1 | Da | Mờ thành lưới hologram rồi tan thành hạt, không bay ra |
| 2 | Lồng ngực | Xương ức và sụn sườn nhấc ra phía trước. Từng xương sườn xòe ra theo hướng xuyên tâm như cánh quạt, lệch nhau theo thứ tự từ trên xuống. Cột sống đứng yên làm trục. Mép phát sáng cyan |
| 3 | Cơ quan lân cận | Dạ dày, túi mật, thận, lách, đáy phổi trượt ra xa và mờ còn 30% |
| 4 | Phân thùy gan | 8 phân thùy tách nhau theo các mặt phẳng phân thùy. Phân thùy chứa u tách ít nhất để u vẫn ở giữa khung hình |
| 5 | Cây mạch | Tĩnh mạch gan nhấc lên theo hướng tĩnh mạch chủ dưới, tĩnh mạch cửa hạ xuống theo hướng cửa gan. Hạt dòng chảy vẫn chạy |
| 6 | Khối u | Hiện vỏ bán trong suốt dày bằng biên an toàn quanh u, nở ra rồi thu về. Nhịp phát sáng mạnh hơn |

**Chi tiết thị giác:**
- Mỗi mảnh để lại bóng mờ hologram ở vị trí gốc, nối với mảnh bằng đường chấm sáng mảnh.
- Nhãn tên chỉ hiện cho mảnh lớn và mảnh nguy cơ (`role: risk`).
- Easing kiểu lò xo, các mảnh trong cùng đợt lệch nhau 40–80 ms.
- Tách hết thì toàn bộ cụm trôi xoay rất chậm.
- Lắp lại chạy ngược thứ tự, khoảng 1,5 giây, mảnh khớp vào có chớp sáng ở mép.

**Tương tác:**
- Thanh trượt mức tách 0–100%, điều khiển bằng chuột, G8 hoặc giọng nói.
- Tách theo cụm, ví dụ chỉ tách phân thùy gan.
- Cô lập một mảnh: trỏ (G4 hoặc chuột) để tô sáng, rồi air tap (G5), kéo mảnh ra giữa (G9), nhấp chuột hoặc nói "isolate". Các mảnh khác mờ còn 15%. Thẻ thông tin hiện tên, `plainName`, thể tích, khoảng cách tới khối u. Nói "back" hoặc bấm Esc để trả về.

**Hành vi với tính năng khác:**
- Volume rendering và MPR tự ẩn khi mức tách > 0.
- Cắt gan (F3) và kim đốt (F4) bị khóa khi đang tách, vì khoảng cách chỉ đúng ở vị trí gốc.
- Patient Mode tách chậm hơn (khoảng 5 giây), mỗi đợt dừng kèm một câu giải thích.

**Đã làm (bản 0.8):** tách theo đợt 1–6 (da mờ dần, xương sườn xòe theo hướng xuyên tâm quanh trục cột sống và nghiêng 8°, xương ức và sụn sườn nhấc ra trước, cơ quan lân cận trượt ra và mờ còn 30%, tĩnh mạch gan nhấc lên, tĩnh mạch cửa hạ xuống, vỏ biên an toàn quanh u nhấp nháy). Có lò xo, lệch nhau trong cùng đợt, đường chấm nối về vị trí gốc, tự xoay chậm khi tách hết, tách theo cụm, cô lập một mảnh kèm khoảng cách tới u. Chưa làm: bóng mờ hologram ở vị trí gốc, nhãn tên nổi, đợt 4 (chờ có phân thùy), các cử chỉ G8 và G9.

**Dữ liệu:** hướng và quãng bay lấy từ trường `explode`. Không có thì hướng từ tâm khối u tới trọng tâm mảnh, quãng bay mặc định theo `group`: xương 60 mm, cơ quan lân cận 80 mm, phân thùy 30 mm, mạch 40 mm.

Mục tiêu: ≥ 60 FPS suốt hoạt cảnh tách và lắp với toàn bộ mảnh của ca mẫu (khoảng 24 xương sườn, 8 phân thùy, 5 cây mạch, 5–8 cơ quan lân cận).
### 7.2 Patient Mode
#### F8. Chế độ giải thích cho bệnh nhân
- Chuyển bằng nút, menu cử chỉ hoặc giọng nói, có hoạt cảnh chuyển tiếp khoảng 1 giây.
- Ẩn số liệu kỹ thuật. Ánh sáng mềm, tông ấm, chữ lớn. Chú thích dùng `plainName`.
- **Kể chuyện theo bước:** cơ thể → lồng ngực trong suốt → lá gan → vị trí u → mạch máu quan trọng gần u → phần gan sẽ bỏ và phần còn lại. Chuyển bước bằng vuốt tay, nút hoặc lệnh "next".
- **Gan tái tạo:** sau bước cắt, hoạt cảnh phần gan còn lại lớn dần, kèm câu giải thích gan có khả năng tự hồi phục kích thước sau mổ. Câu chữ cụ thể do bác sĩ duyệt.
- So sánh kích thước u với vật quen thuộc (quả nho, quả trứng, quả chanh) theo bảng quy đổi thể tích cố định, có hình minh họa đúng tỷ lệ.
#### F9. Hỏi-đáp trực quan
- Hiển thị tóm tắt từ `narrative/summary.*.md`.
- Câu hỏi giọng nói khớp với `qa.json`. Mỗi câu trả lời gắn với một cấu trúc và góc camera:
```json
[
  {
    "questions": ["How much of my liver will be left?", "Còn lại bao nhiêu gan?"],
    "answer": { "vi": "...", "en": "..." },
    "focus": "liver",
    "highlight": ["plannedRemnant"]
  }
]
```
- Câu hỏi không khớp chuyển cho Gemini, trả lời dựa trên `manifest.json`, tóm tắt, câu trả lời soạn sẵn và kết quả các hàm `report_*`, có nhãn "AI-generated". Gemini không được đưa chẩn đoán, tiên lượng hay khuyến cáo điều trị.
- **Bản 1.0:** chỉ tiếng Anh. `narrative/summary.en.md` và `qa.json` do `scripts/build_narrative.py` viết bằng Gemini từ số liệu của ca (thể tích, kích thước u, kế hoạch mổ, khoảng cách u tới mạch đọc từ bản đồ khoảng cách). Theo quyết định của chủ sản phẩm, nội dung không qua người duyệt; ứng dụng ghi nhãn "Prepared answer" hoặc "AI-generated" cạnh mọi câu trả lời.
- So khớp câu hỏi với `qa.json` bằng độ trùng từ (Jaccard trên từ có nghĩa, ngưỡng 0,6), chạy trước mọi lệnh gọi mạng.
#### F10. Chia sẻ bằng mã QR
- Đóng gói trạng thái cảnh (camera, lớp đang bật, phương án cắt đang chọn) thành JSON.
- Mã QR trỏ tới trang xem trên điện thoại, nạp `mobile/scene.glb` và trạng thái cảnh. Trong bản demo dùng dữ liệu ca mẫu công khai.
- Trang điện thoại hỗ trợ xoay, phóng to cảm ứng và chạy lại phần kể chuyện.
### 7.3 Spatial Co-pilot
#### F11. Điều khiển bằng cử chỉ tay
Nguyên tắc: người xem phải thấy **bàn tay tác động trực tiếp lên mô hình**, không chỉ thấy mô hình xoay theo một con trỏ vô hình. Mọi cử chỉ có phản hồi thị giác ngay trong cảnh 3D.

Hai trạng thái: **Khóa** (mặc định) và **Đang điều khiển**. Ở trạng thái Khóa, ứng dụng vẫn theo dõi tay nhưng chỉ nhận G0. Khi thấy tay, hiện gợi ý mờ "Nắm hai tay để điều khiển".

**Bộ cử chỉ:**

| Mã | Cử chỉ | Hành động | Mức |
|---|---|---|---|
| G0 | Nắm 2 tay, giữ yên 1 giây | Chuyển Khóa ↔ Đang điều khiển. Tự khóa sau 30 giây không thấy tay | Khách |
| G1 | 1 tay pinch (chụm ngón cái + ngón trỏ) và kéo | Xoay tự do, có quán tính khi thả | Khách |
| G2 | 2 tay cùng pinch, kéo xa/gần nhau | Phóng to/thu nhỏ về phía điểm giữa hai tay | Khách |
| G3 | Nắm 1 tay và kéo | Dời khung hình (pan) | Trình diễn |
| G4 | Duỗi ngón trỏ, các ngón khác co | Con trỏ. Cấu trúc dưới con trỏ sáng viền. Dừng 0,8 giây để hiện nhãn | Khách |
| G5 | Chạm nhanh ngón cái vào ngón trỏ rồi thả tại chỗ (air tap) | Nhấp: chọn cấu trúc dưới con trỏ, chọn mục menu | Khách |
| G6 | Chữ V, giữ 1 giây | Mở menu tròn quanh bàn tay. Đẩy tay về hướng một mục để chọn trước, G5 để xác nhận. Hạ tay để đóng | Trình diễn |
| G7 | Bàn tay mở vuốt ngang | Chỉ trong Patient Mode: chuyển bước kể chuyện | Trình diễn |
| G8 | 2 bàn tay mở, lòng bàn tay hướng về camera, giữ 0,5 giây rồi kéo xa/gần nhau | Tách/lắp mô hình (F7). Khoảng cách hai tay ánh xạ liên tục sang mức tách 0–100%. Khép hẳn hai tay thì lắp lại hoàn toàn | Khách |
| G9 | Trỏ vào một mảnh (G4), pinch và kéo | Chỉ khi mô hình đang tách: nhấc mảnh đó theo tay. Thả gần tâm màn hình thì cô lập mảnh (F7). Thả chỗ khác thì mảnh bật về vị trí cũ | Trình diễn |
| G10 | 1 bàn tay mở, ngón khép sát nhau, lòng bàn tay hướng về camera, giữ 0,5 giây rồi lướt tay | "Dao cắt". Mặc định điều khiển mặt phẳng cắt hiển thị (F1), mặt cắt hiện ảnh CT. Khi đang dùng công cụ cắt gan (F3), điều khiển mặt cắt gan và số liệu cập nhật theo tay. Ngón tay chỉ lên: mặt cắt đứng, tay lướt trái/phải. Ngón tay chỉ ngang: mặt cắt ngang, tay lướt lên/xuống. Nghiêng bàn tay để nghiêng mặt cắt. Nắm tay để chốt, hạ tay để thoát | Trình diễn |
| G11 | 2 tay khum như đang ôm quả bóng, xoay hai tay quanh tâm | "Ôm hologram": mô hình xoay theo hai tay như đang cầm trong tay. Thử nghiệm, nếu nhận diện không ổn định thì bỏ và dùng G1 | Trình diễn |

Đặt lại camera về góc mặc định nằm trong menu G6 hoặc dùng giọng nói, không có cử chỉ riêng.

**Hai mức cử chỉ:**
- **Khách** (G0, G1, G2, G4, G5, G8): đủ để khách ở gian hàng tự xoay, phóng to, chọn và tách mô hình. Màn hình tập lần đầu (khoảng 60 giây) chỉ dạy mức này.
- **Trình diễn** (thêm G3, G6, G7, G9, G10, G11): dành cho người trình diễn đã tập trước. Bật trong cài đặt hoặc tự bật khi chạy kịch bản trình diễn. Có màn hình tập riêng.

**Quy tắc phân biệt cử chỉ:**
- Khi thấy 2 tay, mọi cử chỉ 1 tay bị bỏ qua, để G0 không bị hiểu nhầm thành G3 lúc tay thứ hai chưa vào khung hình.
- Pinch rồi thả trong vòng 300 ms mà đầu ngón di chuyển chưa quá vùng chết là G5. Di chuyển quá vùng chết là G1 (hoặc G9 nếu con trỏ đang nằm trên một mảnh khi mô hình đang tách). Xoay chỉ bắt đầu sau vùng chết, nên air tap không làm mô hình lệch.
- G8 và G10 cần giữ 0,5 giây để "nạp" trước khi có tác dụng. Sau khi thả G2 phải chờ 400 ms mới nhận G8, vì lúc nhả pinch bàn tay tự mở ra đúng tư thế G8.
- G10 (1 tay, ngón khép) khác G8 (2 tay, ngón xòe). G10 chỉ có ở Surgeon Mode, G7 chỉ có ở Patient Mode, nên hai cử chỉ bàn tay mở này không chồng nhau.
- G7 là cử chỉ động duy nhất. Cần vượt ngưỡng tốc độ, bàn tay mở trong suốt cú vuốt, và nghỉ 1 giây trước khi nhận cú vuốt tiếp theo.
- Sau khi chuyển chế độ hoặc đóng menu, bỏ qua mọi cử chỉ trong 300 ms.

**Phản hồi trực quan:**
- **Bàn tay hologram trong cảnh:** vẽ 21 điểm mốc mỗi tay thành bàn tay neon cyan, đặt trên một mặt phẳng ảo ngay trước mô hình. Đầu ngón tay hắt ánh sáng lên bề mặt mô hình ở gần. Khi pinch, hai đầu ngón chạm nhau chớp sáng.
- **Khoảnh khắc kích hoạt (G0):** hạt sáng tụ về hai bàn tay, vòng tiến trình chạy, rồi mô hình "thức dậy": viền phát sáng một lượt và xoay nhẹ về phía người trình diễn. Khi khóa thì chạy ngược lại, bàn tay hologram tan thành hạt.
- **Nạp năng lượng cho G8:** dải sáng nối giữa hai lòng bàn tay, đậm dần trong 0,5 giây. Khi kéo tay ra, dải sáng căng theo và mô hình tách theo.
- **Dao cắt G10:** một tấm sáng mỏng bám theo cạnh bàn tay, cắt qua mô hình. Mép cắt phát sáng cyan. Khi cắt gan, phần bỏ đi đổi màu ngay theo tay.
- **Tô sáng trước khi hành động:** cấu trúc dưới con trỏ sáng viền trước khi được chọn, để người dùng biết G5 sẽ chọn trúng cái gì.
- Huy hiệu trạng thái phát sáng ở góc màn hình. Vòng tiến trình cho mọi cử chỉ cần giữ. Tên cử chỉ hiện thoáng qua rồi mờ dần. Vệt sáng theo đầu ngón tay khi xoay.
- Khung nhỏ hiện hình webcam kèm khung xương bàn tay, mặc định ẩn, bật được khi cần kiểm tra nhận diện.
- Khi tay gần mép khung hình webcam, mép tương ứng của màn hình sáng lên để nhắc đưa tay vào giữa.

**Yêu cầu kỹ thuật:**
- Chỉ chạy MediaPipe Gesture Recognizer trong Web Worker, không chặn vòng lặp dựng hình.
  - Mỗi lúc chỉ có một khung hình đang xử lý. Mô hình chậm thì bỏ bớt khung, không xếp hàng, để độ trễ không tăng dần.
  - Mặc định dùng CPU (XNNPACK) để không tranh GPU với khung 3D. `?handDelegate=GPU` để thử GPU, `?handRes=1280` để lấy ảnh 720p (mặc định 960×540).
  - Mô hình (`gesture_recognizer.task`, Apache-2.0) và WASM được đóng gói cùng ứng dụng để chạy không cần mạng. Tải mô hình bằng `npm run fetch-models`.
  - Kể cả khi chọn CPU, MediaPipe vẫn dùng WebGL để xử lý ảnh đầu vào. Vì vậy GPU yếu hoặc đang bận vẫn làm mô hình chậm. Mô hình này trả về cả 21 điểm mốc mỗi tay lẫn nhãn cử chỉ có sẵn, nên không cần chạy thêm Hand Landmarker.
- Nhãn có sẵn dùng cho G0 (`Closed_Fist`), G6 (`Victory`) và bàn tay mở (`Open_Palm`). Các cử chỉ còn lại tự nhận diện từ điểm mốc:
  - Pinch: khoảng cách điểm mốc 4 và 8 chia cho kích thước lòng bàn tay, với ngưỡng vào và ngưỡng ra khác nhau để không chập chờn.
  - G4: ngón trỏ duỗi, ba ngón còn lại co. Con trỏ lấy vị trí 2D của đầu ngón trỏ (điểm mốc 8), không lấy hướng ngón, vì khi chỉ về màn hình ngón trỏ hướng thẳng vào webcam và bị ngắn lại trên ảnh. Không dùng nhãn `Pointing_Up` vì nhãn này là ngón trỏ chỉ lên trên.
  - G10: bàn tay mở, góc giữa các ngón kề nhau nhỏ (ngón khép). Hướng mặt cắt lấy từ vector cổ tay → gốc ngón giữa.
  - G11: hai tay, các ngón co một nửa. Góc xoay lấy từ đường nối tâm hai lòng bàn tay.
- Mọi khoảng cách đo theo kích thước lòng bàn tay, để cử chỉ hoạt động như nhau dù người đứng gần hay xa webcam. Khoảng cách hai tay cho G2 và G8 cũng chuẩn hóa như vậy, để không phải dang tay ra khỏi khung hình.
- Lọc rung bằng bộ lọc One Euro, chỉnh riêng cho con trỏ (ưu tiên ổn định), cho xoay (ưu tiên độ trễ thấp) và cho dao cắt (ưu tiên ổn định, vì số liệu thể tích chạy theo).
- Nhiều người trong khung hình: chỉ theo dõi tay của người đã kích hoạt G0, bỏ qua tay nhỏ ở xa.
- Vùng thao tác khuyến nghị: đứng cách webcam 0,6–1,5 m, tránh nguồn sáng mạnh phía sau người. Kiểm tra với ánh sáng sân khấu thật trước buổi demo.
- G10 dùng để phác nhanh đường cắt. Tinh chỉnh mặt cắt cong và đặt điểm kim đốt cần độ chính xác, nên dùng chuột.

**Lý do thiết kế:**
- Pan dùng nắm tay thay cho ngón trỏ. Người trình diễn hay chỉ tay vào màn hình khi nói, dễ làm mô hình trôi. Ngón trỏ dành cho con trỏ.
- Zoom dùng hai tay pinch. Webcam đo chiều sâu kém, và kéo nắm tay lên/xuống dễ lẫn với pan. Vì cùng lý do này, không cử chỉ nào dựa vào việc đưa tay lại gần hay ra xa camera.
- Air tap (G5) thay cho dừng con trỏ 0,8 giây, vì dừng quá chậm khi chọn liên tục.
- G8 dùng lòng bàn tay hướng về camera. Khi hai lòng bàn tay hướng vào nhau, bàn tay quay cạnh về phía webcam, các ngón che nhau và điểm mốc nhận kém nhất.
- Không có cử chỉ giơ ngón cái. Người trình diễn hay giơ ngón cái theo phản xạ khi khán giả vỗ tay.
- Menu tròn chọn theo hướng đẩy tay rồi air tap. Trỏ và dừng 0,8 giây ở từng mục tốn gần 3 giây cho mỗi lần chọn.
- Tự khóa sau 30 giây. Người trình diễn hay hạ tay khi giải thích, khóa nhanh quá thì phải làm lại G0 liên tục trước khán giả.
- G9, G10, G11 là các cử chỉ "chạm vào mô hình", tạo cảm giác cầm và cắt hologram bằng tay thật. Với ca gan, G10 nối thẳng vào tính năng chính (cắt gan ảo), nên đây là khoảnh khắc mạnh nhất của buổi demo.

Mục tiêu:
- Khung hình 3D ≥ 60 FPS khi bật nhận diện tay.
- Độ trễ từ cử động tới màn hình ≤ 100 ms.
- Không kích hoạt nhầm khi nói chuyện bình thường trước camera ở trạng thái Khóa.
- Air tap chọn trúng cấu trúc mong muốn ≥ 90% số lần với cấu trúc rộng từ 40 px trên màn hình.
#### F12. Trợ lý giọng nói
- Kích hoạt bằng phím giữ để nói (Space hoặc nút micro). Không nghe liên tục. Chỉ tiếng Anh.
- **Giọng nói (bản 1.0): Gemini Live API** (`gemini-4-live`). Âm thanh 16 kHz gửi thẳng từ trình duyệt; mô hình gọi hàm và trả lời bằng giọng nói. Tắt phát hiện giọng tự động: giữ phím thì gửi `activityStart`, thả phím thì gửi `activityEnd`. Âm thanh nói trong lúc đang kết nối được đệm lại và gửi sau. Nói chen khi mô hình đang nói thì dừng phát. Mọi hàm khai báo `BLOCKING` để mô hình chờ kết quả rồi nói một lần.
- Dự phòng: không có key hoặc thêm `?voice=webspeech` thì dùng Web Speech API của Chrome, rồi đưa chữ vào đường văn bản.
- **Bảo mật key:** key nằm trong `.env`, chỉ máy chủ nhỏ trên laptop (middleware của Vite dev và preview) đọc. Trình duyệt gọi `/api/generate` (chuyển tiếp tới Gemini) và `/api/live-token` (token tạm, dùng một lần, 1 phút để mở phiên, 30 phút sử dụng). Key không vào bản build.
- Ba tầng hiểu câu, theo thứ tự:
  1. Câu trả lời soạn sẵn (`qa.json`).
  2. Mẫu lệnh cố định với từ khóa, từ đồng nghĩa và `aliases` từ gói. Một phần câu không hiểu thì cả câu chuyển tầng 3. Chạy không cần mạng.
  3. Gemini. Câu nói qua Live. Câu gõ vào ô chữ đi qua phiên Live (trả lời bằng giọng) nếu có, ngược lại qua `generateContent` (`gemini-4-hydrogen`, thinking `low`).
- Hiển thị câu nhận dạng được dạng phụ đề, từng hành động đang thực hiện (ví dụ "Bones → hidden"), câu trả lời và nguồn của nó.
- Nút micro phát sáng theo âm lượng khi đang nghe.

Bộ hàm điều khiển:
| Hàm | Ví dụ lệnh |
|---|---|
| `set_layer_opacity(layer, value)` | "Make the liver 30% transparent" |
| `toggle_layer(layer, visible)` | "Hide the ribs", "Show the segments" |
| `focus_structure(structure)` | "Focus on the hepatic veins", "Zoom to segment 7" |
| `highlight_structure(structure)` | "Highlight the portal vein" |
| `set_view(preset)` | "Top view", "View from the right" |
| `set_mode(mode)` | "Switch to patient mode" |
| `set_layout(layout)` | "Four views" |
| `start_resection(preset?)` | "Start resection", "Show the actual surgical plan" |
| `report_remnant()` | "How much liver is left?" |
| `place_needle(target)` | "Place the needle in the tumor" |
| `report_distance(from, to)` | "How far is the tumor from the right hepatic vein?" |
| `narrative_step(direction)` | "Next", "Back" |
| `explode(level, group?)` | "Explode the model", "Separate the segments", "Explode halfway" |
| `assemble()` | "Put it back together" |
| `isolate_structure(structure)` | "Isolate the tumor", "Isolate segment 7" |
| `reset_camera()` / `undo()` | "Reset view", "Undo" |
| `stop_resection()`, `remove_needle()` | "Stop the resection", "Remove the needle" |
| `report_ablation()` | "Is the tumor fully covered?" |

Bản 1.0 chưa có `set_mode`, `narrative_step` (chờ Patient Mode) và `undo`. Tham số cấu trúc là enum các id của ca.

Câu "Hide the ribs and focus on the hepatic veins" được tách thành `toggle_layer("bone", false)` rồi `focus_structure("hepatic_veins")`.

Mục tiêu: lệnh theo mẫu phản hồi ≤ 1,5 giây sau khi nói xong. Lệnh qua LLM ≤ 4 giây.

Đo trên máy phát triển (không qua trình duyệt): phiên Live mở trong khoảng 1,3 giây, gọi hàm sau khoảng 0,4 giây, câu trả lời nói xong sau khoảng 4 giây. `generateContent` mất 3–6 giây mỗi lượt, nên một câu hỏi cần 2 lượt (gọi hàm rồi trả lời) vượt mục tiêu 4 giây. Vì vậy câu gõ cũng ưu tiên đi qua Live.
## 8. Ngôn ngữ thiết kế: Công nghệ Y tế Tương lai
### 8.1 Nguyên tắc
- **Nền tối sâu:** đen gần tuyệt đối (`#05070A`) để mô hình phát sáng nổi bật.
- **Kính mờ:** bảng điều khiển và thẻ chú thích nổi trên mô hình, làm mờ nền phía sau. `backdrop-filter` trên canvas WebGL tốn GPU, nên chỉ dùng cho vài bảng nhỏ và có tùy chọn tắt khi FPS giảm.
- **Viền neon:** viền 1px phát sáng chỉ cho thành phần đang chọn hoặc đang cảnh báo.
- **Chuyển động có chủ đích:** camera bay mượt 300–600 ms. Thẻ thông tin trượt và mờ dần khi xuất hiện, có đường nối tới cấu trúc.
- **Chữ:** sans-serif hiện đại cho văn bản, monospace cho số liệu. Hiệu ứng "đang giải mã" chỉ cho chữ nhỏ ở thẻ kỹ thuật.
- **Âm thanh (tùy chọn):** tiếng "tách" nhẹ khi cử chỉ được nhận, tiếng ù trầm khi chuyển sang mức Nguy hiểm.
### 8.2 Bảng màu
| Vai trò | Màu | Dùng cho |
|---|---|---|
| Nền | `#05070A` | Vùng 3D, nền ứng dụng |
| Bề mặt kính | trắng 6–10% độ đục | Bảng điều khiển, thẻ |
| Nhấn chính / An toàn | Cyan `#22D3EE` | Thành phần chọn, trạng thái an toàn, hologram |
| Cận kề | Amber `#F59E0B` | Cảnh báo mức vừa |
| Nguy hiểm | Crimson `#F43F5E` | Cảnh báo nghiêm trọng |
| Chữ chính | `#E6EDF3` | Văn bản |

Màu giải phẫu theo quy ước thường dùng trong dựng hình gan 3D, tách khỏi màu cảnh báo:
| Cấu trúc | Màu gợi ý |
|---|---|
| Nhu mô gan | Nâu hổ phách `#B45309`, dạng thủy tinh |
| Tĩnh mạch cửa | Tím `#7C3AED` |
| Tĩnh mạch gan, tĩnh mạch chủ dưới | Xanh lam `#2563EB` |
| Động mạch, động mạch chủ | Đỏ thẫm `#B91C1C` |
| Khối u | Vàng `#FACC15` |
| Xương | Cyan hologram, viền phát sáng |
| Phân thùy Couinaud | 8 màu pastel, độ đục thấp |
| Phần gan bỏ đi (F3) | Đỏ hồng bán trong suốt |
| Phần gan còn lại (F3) | Xanh ngọc dịu |
| Vùng mất máu nuôi / mất dẫn lưu (F3) | Tím sẫm có sọc chéo chuyển động, để không lẫn với tĩnh mạch cửa |

Mức cảnh báo có thêm biểu tượng và chữ ("Cận kề", "Nguy hiểm") bên cạnh màu.
### 8.3 Patient Mode
Nền xám xanh đậm thay cho đen tuyền, ánh sáng ấm, bỏ viền neon cảnh báo, chữ lớn, mỗi màn hình một thông điệp. Phần gan bỏ đi dùng màu xám nhạt thay cho đỏ, để không gây sợ.
## 9. Yêu cầu kỹ thuật
| Nhóm | Yêu cầu |
|---|---|
| Nền tảng | Ứng dụng web, Chrome hoặc Edge bản mới, WebGL2 (WebGPU nếu có) |
| Phần cứng trình diễn | Laptop có GPU rời, webcam 720p trở lên, micro |
| Hiệu năng | ≥ 60 FPS ở 1080p khi bật volume, toàn bộ mesh và nhận diện tay |
| Cắt gan ảo | Số liệu thể tích cập nhật ≤ 100 ms khi kéo mặt cắt. Hoạt cảnh mesh boolean ≤ 1 giây |
| Nạp ca | Gói khoảng 200 MB hiển thị đầy đủ trong ≤ 10 giây |
| Offline | Dựng hình, cắt gan, kim đốt, cử chỉ tay, mẫu lệnh cố định và câu trả lời soạn sẵn chạy không cần Internet. Giọng nói và câu hỏi tự do cần mạng (Gemini) |
| LLM | Gemini qua máy chủ nhỏ giữ key (`GEMINI_API_KEY` trong `.env`). Không có key thì chỉ dùng mẫu lệnh cố định, câu trả lời soạn sẵn và Web Speech. Dữ liệu ca mẫu (công khai) được gửi tới Google |
| Ngôn ngữ | Giao diện tiếng Anh |
| Dự phòng | Mọi tính năng dùng được bằng chuột và bàn phím khi webcam hoặc micro gặp sự cố |
## 10. Giới hạn đã biết
- Mặt cắt phẳng vô hạn: khi u nằm sâu, mọi mặt phẳng giữ đủ biên đều bỏ đi nhiều gan. Ở ca mẫu CRLM-CT-1001, u sâu tối thiểu 15 mm dưới bao gan, mặt phẳng tốt nhất bỏ khoảng 770 ml, trong khi phương án mổ thật (cắt hình chêm) chỉ bỏ 88 ml. Mặt cong gợi ý tự động bỏ 103 ml, còn 94,1% gan, sát phương án thật (chênh 16 ml).
- Mặt cong 3×3 chỉ uốn được một lần theo mỗi hướng (dạng lòng chảo hoặc yên ngựa), chưa đi vòng được quanh nhiều u cùng lúc.
- Biên an toàn trên mặt cong là khoảng cách xấp xỉ bậc một (f / |∇f|), sai số tăng khi mặt cong uốn mạnh gần u.
- Không có mô hình phân vùng chạy trong ứng dụng. Mọi phân vùng làm sẵn offline. Trợ lý dùng Gemini trên cloud.
- CT chụp lúc nín thở, mô hình là tĩnh. Gan thật di chuyển theo nhịp thở và biến dạng khi mổ.
- Ranh giới phân thùy Couinaud từ AI chỉ là ước lượng. Phân thùy thật xác định theo cây tĩnh mạch cửa và khác nhau giữa người.
- Vùng cấp máu tính bằng nhánh mạch gần nhất là xấp xỉ hình học, không phải mô phỏng tưới máu.
- Vùng đốt mô phỏng là khối bầu dục cố định. Cảnh báo tản nhiệt chỉ là gợi ý định tính.
- Thể tích gan còn lại không phản ánh chức năng gan (xơ gan, tổn thương do hóa trị).
- Ngưỡng trong `thresholds` là mức tham khảo, không phải khuyến cáo lâm sàng.
- Không có quy trình bác sĩ duyệt kết quả, nhật ký, ẩn danh hóa tự động.
- Mã QR trỏ tới máy chủ demo, chưa có giải pháp chia sẻ an toàn cho dữ liệu bệnh nhân thật.
- Câu trả lời của Gemini và nội dung `narrative/` không qua người duyệt. Chỉ có chỉ dẫn hệ thống (chỉ trả lời từ dữ liệu ca, không tư vấn y khoa) và nhãn nguồn.
- Chế độ tháo rời (F7) là hình minh họa, vị trí các mảnh khi tách không mang ý nghĩa giải phẫu.
## Phụ lục: Thuật ngữ
| Thuật ngữ | Nghĩa |
|---|---|
| Digital Twin | Bản sao số 3D của giải phẫu người bệnh dựng từ ảnh chụp |
| Case Package | Gói dữ liệu đã xử lý offline mà ứng dụng nạp vào |
| MPR | Multi-planar reconstruction, hiển thị 3 mặt cắt chuẩn |
| Thì tĩnh mạch cửa | Thời điểm chụp CT khoảng 60–70 giây sau tiêm thuốc cản quang, tĩnh mạch cửa và tĩnh mạch gan cùng sáng |
| HU | Đơn vị Hounsfield, thang đo độ cản quang trên CT |
| Couinaud | Cách chia gan thành 8 phân thùy theo cây tĩnh mạch cửa và tĩnh mạch gan |
| Phần gan còn lại (FLR) | Future liver remnant, thể tích gan còn lại sau cắt, thường tính theo % gan không tính u |
| Biên an toàn | Khoảng cách từ đường cắt hoặc rìa vùng đốt tới rìa khối u |
| Đốt u (ablation) | Phá hủy khối u bằng nhiệt qua kim đặt xuyên da, ví dụ đốt vi sóng |
| Tản nhiệt (heat sink) | Mạch máu lớn gần vùng đốt mang nhiệt đi, làm vùng đốt nhỏ hơn dự kiến |
| RAS / LPS | Hệ tọa độ Right-Anterior-Superior (NIfTI) / Left-Posterior-Superior (DICOM), đơn vị mm |
| Watertight mesh | Mesh kín, không lỗ hở, cần để cắt mesh boolean |
| OIT | Order-independent transparency, kỹ thuật vẽ nhiều lớp trong suốt không phụ thuộc thứ tự |

## 11. Tiến độ triển khai
### 11.1 Đã có
| Hạng mục | Nội dung | Vị trí |
|---|---|---|
| Pipeline offline | Dựng Case Package từ một ca Colorectal-Liver-Metastases: CT, nhãn tổng hợp (nhãn gốc + VISTA3D), phần gan còn lại theo kế hoạch, bản đồ khoảng cách, cây mạch, vùng cấp máu / dẫn lưu, mesh, manifest | `scripts/build_case.py` |
| Ca mẫu | CRLM-CT-1001: 51 cấu trúc, 1,29 triệu tam giác, 42 MB | `cases/crlm-ct-1001/` (không đưa lên git) |
| F9, F12 trợ lý | Lớp lệnh chung 17 hàm, mẫu lệnh cố định, so khớp `qa.json`, Gemini gọi hàm qua `/api/generate`, Gemini Live giữ-phím-để-nói có phụ đề và giọng trả lời, Web Speech dự phòng, khoảng cách bề mặt giữa hai cấu trúc chính xác trên đỉnh mesh. Bước pipeline viết `narrative/` bằng Gemini. Kiểm thử đơn vị cho mẫu lệnh, so khớp câu hỏi và khoảng cách; kiểm thử đầu-cuối bằng micro giả với giọng tổng hợp | `app/src/assistant/`, `app/server/gemini.ts`, `scripts/build_narrative.py` |
| F4 kim đốt | Điểm vào bám da, đầu kim kéo trong mặt phẳng nhìn, kiểm tra đường kim, khoảng cách mạch nguy cơ, cửa sổ da và gợi ý điểm vào, vùng đốt nở ra, vỏ u cộng biên nhấp nháy đỏ chỗ chưa phủ, cảnh báo tản nhiệt, danh sách cấu trúc gần nhất, kim và vùng đốt hiện trên lát cắt. Kiểm thử đơn vị trên khối dữ liệu tổng hợp | `app/src/ablation/`, `app/src/scene/needleWidget.ts` |
| F2 MPR | 4 khung (NiiVue + Three.js), lớp nhãn, viền u và đường cắt trên lát cắt, đồng bộ con trỏ hai chiều, đo khoảng cách, cửa sổ HU | `app/src/scene/mpr.ts` |
| F7 tháo rời | Tách 5 đợt có lò xo và đường chấm, tách theo cụm, cô lập mảnh, khóa cắt gan và 4 khung khi đang tách | `app/src/scene/explode.ts` |
| F11 bản thử cử chỉ tay | G0 (nắm 2 tay 1 giây: khóa / điều khiển, tự khóa sau 30 giây), G1 (pinch kéo để xoay, có quán tính), G2 (pinch 2 tay để phóng to). Bàn tay neon vẽ trên lớp 2D phủ khung 3D, chớp sáng khi pinch, vòng tiến trình G0, mép màn hình sáng khi tay gần mép khung webcam, khung webcam nhỏ, bảng đo FPS và độ trễ. Bộ máy trạng thái cử chỉ có kiểm thử đơn vị (`npm test`) | `app/src/gesture/` |
| F3 mặt cong và chốt | Lưới 3×3 điểm điều khiển kéo bằng chuột, gợi ý mặt cắt cho cả mặt phẳng và mặt cong, mesh boolean bằng manifold-3d (khoảng 0,6–1 giây trên mesh gan 150.000 tam giác), mảnh bỏ đi nhấc ra kèm khối u, mép cắt phát sáng | `app/src/resection/`, `app/src/scene/cutWidget.ts` |
| Ứng dụng web, mốc 1 | Vite + TypeScript + Three.js. Nạp gói từ thư mục kéo-thả hoặc ca mẫu, kiểm tra tệp thiếu. Dựng hình F1 (gan thủy tinh, xương và da dạng hologram, vật thể trong suốt bằng cộng màu nên không phụ thuộc thứ tự vẽ, quét hiện hình 4 giây, thanh độ mờ theo lớp, 3 thiết lập góc nhìn). F6 bảng số liệu. F3 cắt gan bằng mặt phẳng: kéo / nghiêng bằng gizmo, % gan còn lại và % gan có chức năng (tính trong Web Worker, khoảng 35 ms), biên an toàn tới u, danh sách nhánh bị cắt, tô vùng mất máu nuôi / mất dẫn lưu sọc tím, ẩn phần bỏ đi, bóng mờ phương án mổ thật, lưu 3 phương án. Chọn cấu trúc bằng chuột, thẻ thông tin | `app/` |

### 11.2 Việc tiếp theo, theo thứ tự ưu tiên
1. Đo bản thử F11 trên laptop trình diễn (mục 11.3). Nếu đạt thì thêm G4, G5, G8 và nối G10 vào mặt cắt F3. Bàn tay hologram chuyển vào cảnh 3D.
2. Phân thùy Couinaud (TotalSegmentator `liver_segments`) cho F5, F7 đợt 4 và trường `segments` của u.
3. Phần còn lại của F7 (bóng mờ, nhãn, G8, G9). Gợi ý điểm vào của F4 nên tránh cả xương.
4. F8 Patient Mode (dùng lại trợ lý: `set_mode`, `narrative_step`), F10 mã QR.
5. Nạp gói `.zip` (hiện chỉ nhận thư mục).

### 11.3 Cách đo bản thử cử chỉ tay
Chrome headless trên máy phát triển vẽ WebGL bằng SwiftShader, tức là vẽ bằng CPU (NiiVue in ra tên renderer khi khởi động). Vì vậy mọi số FPS và thời gian mô hình đo ở đó không phản ánh laptop có GPU, kể cả các số đo ở các mục trước. Kết quả ở đó: không nạp ca thì 60 FPS, mô hình 40–90 ms mỗi khung. Có khung 3D thì 1 FPS, 800 ms.

Trên laptop trình diễn:
1. `cd app && npm install && npm run fetch-models && npm run dev`, mở bằng Chrome thường, bấm "Open demo case", rồi "Enable hand control".
2. Ghi lại ba dòng trong bảng đo ở bảng bên trái (render FPS, thời gian mô hình, độ trễ từ lúc chụp tới lúc áp dụng) trong ba trường hợp: chỉ xoay mô hình; đang cắt gan (F3); và mở lại với `?handDelegate=GPU`.
3. Đạt khi: render ≥ 60 FPS, độ trễ chụp → áp dụng ≤ 70 ms (cộng thêm khoảng 30 ms của webcam và màn hình là ≤ 100 ms), và nói chuyện trước camera 2 phút ở trạng thái Khóa mà không tự kích hoạt.

