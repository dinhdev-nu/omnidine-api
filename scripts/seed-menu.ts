import { Types } from 'mongoose';
import { randomUUID } from 'node:crypto';
import type { MenuCategory } from 'src/modules/menu/persistence/menu-category.schema';
import type { MenuItem } from 'src/modules/menu/persistence/menu-item.schema';
import type { Table } from 'src/modules/tables/persistence/table.schema';

type VenueCode = 'A1' | 'A2' | 'B1';
type Dish = [name: string, price: number, description: string, available?: boolean];

const MENUS: Record<VenueCode, Record<string, Dish[]>> = {
  A1: {
    'Suất trong ngày': [
      ['X', 50_000, 'Cơm gà xé, rau luộc và canh theo ngày.'],
      ['Y', 30_000, 'Bánh mì thịt nướng kèm đồ chua.'],
    ],
    'Khai vị': [
      ['Gỏi cuốn tôm thịt', 42_000, 'Ba cuốn tôm, ba chỉ và rau thơm, chấm tương đậu.'],
      ['Chả giò hải sản', 55_000, 'Bốn cuốn nhân tôm mực, ăn kèm xà lách.'],
      ['Gỏi ngó sen', 68_000, 'Ngó sen giòn trộn tôm, thịt và đậu phộng.'],
      ['Đậu hũ sả ớt', 38_000, 'Đậu hũ chiên vàng, phủ sả băm và ớt tươi.'],
      ['Bánh bèo chén', 40_000, 'Sáu chén bánh bèo tôm chấy, mỡ hành.', false],
    ],
    'Cơm phần': [
      ['Cơm tấm sườn bì', 58_000, 'Sườn nướng mật ong, bì trộn thính và nước mắm.'],
      ['Cơm gà xối mỡ', 62_000, 'Đùi gà da giòn, cơm chiên tỏi và dưa leo.'],
      ['Cơm bò lúc lắc', 85_000, 'Bò áp chảo với ớt chuông và hành tây.'],
      ['Cơm cá kho tiêu', 55_000, 'Cá lóc kho tiêu xanh, ăn kèm rau luộc.'],
      ['Cơm chiên hải sản', 72_000, 'Cơm rang tôm, mực, trứng và rau củ.'],
      ['Cơm nấm kho', 48_000, 'Nấm đùi gà kho gừng, đậu hũ và cải thìa.'],
    ],
    'Bún, phở và mì': [
      ['Phở bò tái nạm', 65_000, 'Bánh phở tươi, bò tái, nạm và nước dùng xương.'],
      ['Bún thịt nướng', 52_000, 'Thịt nướng sả, rau sống, đậu phộng và mỡ hành.'],
      ['Bún chả cá', 55_000, 'Chả cá thu, cà chua và thơm trong nước dùng thanh.'],
      ['Bún riêu cua', 58_000, 'Riêu cua đồng, đậu hũ và rau muống bào.'],
      ['Mì Quảng gà', 60_000, 'Gà kho nghệ, trứng cút và bánh tráng mè.'],
      ['Hủ tiếu Nam Vang', 68_000, 'Tôm, thịt bằm, gan và hẹ.', false],
    ],
    'Món dùng chung': [
      ['Canh chua cá lóc', 98_000, 'Cá lóc nấu me với đậu bắp, bạc hà và cà chua.'],
      ['Thịt kho trứng', 88_000, 'Ba chỉ kho nước dừa cùng trứng vịt.'],
      ['Gà rang gừng', 95_000, 'Gà ta rang gừng tươi và lá chanh.'],
      ['Rau muống xào tỏi', 45_000, 'Rau muống xào lửa lớn với tỏi đập dập.'],
      ['Cá basa kho tộ', 92_000, 'Cá kho niêu với nước màu, tiêu và hành lá.'],
    ],
    'Tráng miệng': [
      ['Chè hạt sen', 32_000, 'Hạt sen nấu đường phèn và nhãn.'],
      ['Bánh flan', 22_000, 'Bánh trứng sữa với caramel và đá bào.'],
      ['Sữa chua nếp cẩm', 28_000, 'Nếp cẩm dẻo, sữa chua và nước cốt dừa.'],
      ['Trái cây theo mùa', 45_000, 'Đĩa trái cây tươi dùng kèm muối ớt.'],
    ],
    'Thức uống': [
      ['Trà đá', 5_000, 'Trà lài ủ lạnh.'],
      ['Trà tắc', 20_000, 'Trà đen pha tắc tươi và đường mía.'],
      ['Cà phê sữa đá', 29_000, 'Cà phê phin đậm vị, sữa đặc và đá.'],
      ['Nước cam ép', 35_000, 'Cam sành vắt tại quầy.'],
      ['Nước dừa tươi', 32_000, 'Dừa xiêm nguyên trái ướp lạnh.', false],
    ],
  },
  A2: {
    'Bún Huế': [
      ['Bún bò A2', 65_000, 'Bắp bò, chả cua và nước dùng thơm sả.'],
      ['Bún giò heo', 55_000, 'Giò heo hầm mềm, bún sợi lớn và rau thơm.'],
    ],
    'Nước nhà làm': [['Nước sâm', 18_000, 'Nước sâm lá dứa và mía lau.']],
  },
  B1: {
    'Cơm gà Hội An': [
      ['Cơm gà B1', 75_000, 'Cơm nghệ, gà xé, hành tây và rau răm.'],
      ['Cơm đùi gà', 89_000, 'Đùi gà luộc nguyên chiếc kèm gỏi đu đủ.'],
      ['Cơm lòng gà', 59_000, 'Lòng gà xào nghệ và hành phi.'],
      ['Cơm gà trứng non', 85_000, 'Gà xé trộn trứng non và rau răm.', false],
      ['Cơm gà quay', 79_000, 'Gà quay ngũ vị, xốt gừng và dưa leo.'],
    ],
    'Ăn kèm': [
      ['Gỏi gà xé phay', 95_000, 'Gà ta bóp chua ngọt cùng hành tây và rau thơm.'],
      ['Cháo gà', 42_000, 'Cháo nấu nước luộc gà, rắc tiêu và hành lá.'],
      ['Trứng lòng đào', 12_000, 'Một quả trứng gà luộc lòng đào.'],
      ['Cơm nghệ thêm', 15_000, 'Một chén cơm nấu nước luộc gà và nghệ.'],
    ],
    'Giải khát': [
      ['Trà thảo mộc', 25_000, 'Trà sả, gừng và chanh tươi.'],
      ['Nước chanh dây', 28_000, 'Chanh dây tươi pha đường phèn.'],
      ['Sữa bắp', 22_000, 'Sữa bắp nấu lá dứa, dùng lạnh.'],
    ],
  },
};

const TABLE_COUNTS = { A1: 16, A2: 2, B1: 8 };

export function demoMenu(
  code: VenueCode,
  restaurantId: Types.ObjectId,
  createdAt: Date,
): { categories: MenuCategory[]; items: MenuItem[]; tables: Table[] } {
  const shared = { restaurant_id: restaurantId, created_at: createdAt, updated_at: createdAt };
  const categories: MenuCategory[] = [];
  const items: MenuItem[] = [];
  for (const [name, dishes] of Object.entries(MENUS[code])) {
    const categoryId = new Types.ObjectId();
    categories.push({
      ...shared,
      _id: categoryId,
      name,
      description: null,
      sort_order: categories.length,
      is_active: true,
      __v: 0,
    });
    for (const [dish, price, description, available = true] of dishes) {
      items.push({
        ...shared,
        _id: new Types.ObjectId(),
        category_id: categoryId,
        name: dish,
        description,
        base_price: price,
        image_url: null,
        image_public_id: null,
        is_available: available,
        sort_order: items.length,
        deleted_at: null,
      });
    }
  }

  const count = TABLE_COUNTS[code];
  const tables = Array.from({ length: count }, (_, index): Table => {
    const number = index + 1;
    const isActive = code === 'A2' || number < count;
    return {
      ...shared,
      _id: new Types.ObjectId(),
      table_number: code === 'A1' ? `T${number}` : `${code}-T${number}`,
      name: number > 4 ? `Sân vườn ${number - 4}` : null,
      capacity: [4, 4, 2, 6][index % 4],
      notes: isActive ? null : 'Tạm ngừng để sửa bàn.',
      qr_code: randomUUID(),
      status: 'available',
      is_active: isActive,
      active_order_id: null,
    };
  });
  return { categories, items, tables };
}
