const { Client, GatewayIntentBits, SlashCommandBuilder, EmbedBuilder, AttachmentBuilder, REST, Routes, PermissionFlagsBits, ChannelType } = require('discord.js');
const fs = require('fs');
const https = require('https');
const http = require('http');
const QRCode = require('qrcode');
const Jimp = require('jimp');
const jsQR = require('jsqr');

const TOKEN = process.env.TOKEN;
const CLIENT_ID = process.env.CLIENT_ID;

const client = new Client({ intents: [GatewayIntentBits.Guilds] });

const DATA_FILE = './data.json';
const CONFIG_FILE = './config.json';
const STOCKS_FILE = './stocks.json';

function loadStocks() {
    if (!fs.existsSync(STOCKS_FILE)) fs.writeFileSync(STOCKS_FILE, JSON.stringify({}));
    return JSON.parse(fs.readFileSync(STOCKS_FILE));
}

function saveStocks(stocks) {
    fs.writeFileSync(STOCKS_FILE, JSON.stringify(stocks, null, 2));
}

function updateStockPrices() {
    const stocks = loadStocks();
    for (const sym of Object.keys(stocks)) {
        const s = stocks[sym];
        const volatility = 0.08;
        const drift = (Math.random() - 0.48) * volatility;
        const newPrice = Math.max(1, Math.round(s.price * (1 + drift)));
        s.prevPrice = s.price;
        s.change = parseFloat((((newPrice - s.price) / s.price) * 100).toFixed(2));
        s.price = newPrice;
        s.history = [...s.history.slice(-4), newPrice];
        s.volume = 0;
    }
    saveStocks(stocks);
    console.log(`[${new Date().toLocaleTimeString('th-TH')}] อัปเดตราคาหุ้นแล้ว`);
}

function loadData() {
    if (!fs.existsSync(DATA_FILE)) fs.writeFileSync(DATA_FILE, JSON.stringify({}));
    return JSON.parse(fs.readFileSync(DATA_FILE));
}

function saveData(data) {
    fs.writeFileSync(DATA_FILE, JSON.stringify(data, null, 2));
}

function loadConfig() {
    if (!fs.existsSync(CONFIG_FILE)) fs.writeFileSync(CONFIG_FILE, JSON.stringify({}));
    return JSON.parse(fs.readFileSync(CONFIG_FILE));
}

function saveConfig(config) {
    fs.writeFileSync(CONFIG_FILE, JSON.stringify(config, null, 2));
}

function getUser(userId) {
    const data = loadData();
    if (!data[userId]) {
        data[userId] = {
            balance: 0,
            deposited: 0,
            loggedIn: false,
            shop: null,
            shopOpen: false,
            home: null,
            lastWork: null,
        };
        saveData(data);
    }
    return data[userId];
}

function updateUser(userId, updates) {
    const data = loadData();
    data[userId] = { ...data[userId], ...updates };
    saveData(data);
}

function requireLogin(interaction) {
    const user = getUser(interaction.user.id);
    if (!user.loggedIn) {
        const embed = new EmbedBuilder()
            .setColor(0xff0000)
            .setTitle('❌ ยังไม่ได้เข้าสู่ระบบ')
            .setDescription('กรุณาใช้คำสั่ง `/login` ก่อนใช้งานระบบ');
        interaction.reply({ embeds: [embed], ephemeral: true });
        return false;
    }
    return true;
}

function sanitizeChannelName(name) {
    return name.toLowerCase().replace(/\s+/g, '-').replace(/[^a-z0-9ก-๙\-]/g, '').slice(0, 90) || 'channel';
}

async function getOrCreateCategory(guild, categoryName) {
    let category = guild.channels.cache.find(c => c.type === ChannelType.GuildCategory && c.name === categoryName);
    if (!category) {
        category = await guild.channels.create({ name: categoryName, type: ChannelType.GuildCategory });
    }
    return category;
}

function downloadImage(url) {
    return new Promise((resolve, reject) => {
        const proto = url.startsWith('https') ? https : http;
        proto.get(url, res => {
            const chunks = [];
            res.on('data', chunk => chunks.push(chunk));
            res.on('end', () => resolve(Buffer.concat(chunks)));
            res.on('error', reject);
        }).on('error', reject);
    });
}

const commands = [
    new SlashCommandBuilder()
        .setName('login')
        .setDescription('เข้าสู่ระบบ / ลงทะเบียน'),

    new SlashCommandBuilder()
        .setName('balance')
        .setDescription('ดูยอดเงินในกระเป๋าและธนาคาร'),

    new SlashCommandBuilder()
        .setName('work')
        .setDescription('ทำงานเพื่อรับเงิน (คูลดาวน์ 30 นาที)'),

    new SlashCommandBuilder()
        .setName('give')
        .setDescription('ให้เงินผู้อื่น')
        .addUserOption(opt => opt.setName('user').setDescription('ผู้รับเงิน').setRequired(true))
        .addIntegerOption(opt => opt.setName('amount').setDescription('จำนวนเงิน').setRequired(true).setMinValue(1)),

    new SlashCommandBuilder()
        .setName('deploysit')
        .setDescription('ฝากเงินเข้าธนาคาร')
        .addIntegerOption(opt => opt.setName('amount').setDescription('จำนวนเงิน').setRequired(true).setMinValue(1)),

    new SlashCommandBuilder()
        .setName('withdraw')
        .setDescription('เอาตังที่ฝากมาจาก deploysit')
        .addIntegerOption(opt => opt.setName('amount').setDescription('จำนวนเงิน').setRequired(true).setMinValue(1)),

    new SlashCommandBuilder()
        .setName('newshop')
        .setDescription('เปิดร้านค้าใหม่ (ค่าใช้จ่าย 500 บาท)')
        .addStringOption(opt => opt.setName('name').setDescription('ชื่อร้านค้า').setRequired(true)),

    new SlashCommandBuilder()
        .setName('openshop')
        .setDescription('เปิดร้านของคุณ'),

    new SlashCommandBuilder()
        .setName('closeshop')
        .setDescription('ปิดร้านของคุณ'),

    new SlashCommandBuilder()
        .setName('newhome')
        .setDescription('ซื้อบ้านใหม่ (ค่าใช้จ่าย 1000 บาท)')
        .addStringOption(opt => opt.setName('name').setDescription('ชื่อบ้าน').setRequired(true)),

    new SlashCommandBuilder()
        .setName('qrscan')
        .setDescription('สร้าง QR Code ของคุณสำหรับรับเงิน'),

    new SlashCommandBuilder()
        .setName('scanqr')
        .setDescription('แสกน QR Code เพื่อโอนเงินให้เจ้าของ')
        .addAttachmentOption(opt => opt.setName('qr').setDescription('อัปโหลดรูป QR Code').setRequired(true))
        .addIntegerOption(opt => opt.setName('amount').setDescription('จำนวนเงินที่จะโอน').setRequired(true).setMinValue(1)),

    new SlashCommandBuilder()
        .setName('setdeposit')
        .setDescription('[แอดมิน] ตั้งช่องสำหรับประกาศการฝากเงิน')
        .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
        .addChannelOption(opt => opt.setName('channel').setDescription('ช่องที่จะประกาศ').setRequired(true)),

    new SlashCommandBuilder()
        .setName('job')
        .setDescription('ดูรายการอาชีพและรายได้ทั้งหมด'),

    new SlashCommandBuilder()
        .setName('shoplist')
        .setDescription('ดูรายชื่อร้านค้าที่เปิดอยู่ทั้งหมด'),

    new SlashCommandBuilder()
        .setName('help')
        .setDescription('ดูคำสั่งทั้งหมดของบอท'),

    new SlashCommandBuilder()
        .setName('profile')
        .setDescription('ดูโปรไฟล์ของคุณหรือผู้อื่น')
        .addUserOption(opt => opt.setName('user').setDescription('ผู้ใช้ที่ต้องการดู (ไม่ระบุ = ดูของตัวเอง)').setRequired(false)),

    new SlashCommandBuilder()
        .setName('invite')
        .setDescription('เชิญเพื่อนเข้าบ้านของคุณ')
        .addUserOption(opt => opt.setName('user').setDescription('เพื่อนที่จะเชิญ').setRequired(true)),

    new SlashCommandBuilder()
        .setName('uninvite')
        .setDescription('เตะเพื่อนออกจากบ้านของคุณ')
        .addUserOption(opt => opt.setName('user').setDescription('เพื่อนที่จะเตะออก').setRequired(true)),

    new SlashCommandBuilder()
        .setName('stock')
        .setDescription('ระบบตลาดหุ้น')
        .addSubcommand(sub => sub
            .setName('list')
            .setDescription('ดูรายการหุ้นทั้งหมดและราคาปัจจุบัน'))
        .addSubcommand(sub => sub
            .setName('info')
            .setDescription('ดูข้อมูลหุ้นแต่ละตัว')
            .addStringOption(opt => opt
                .setName('symbol')
                .setDescription('ชื่อย่อหุ้น')
                .setRequired(true)
                .addChoices(
                    { name: '🤖 SKBD - Skibidi Corp', value: 'SKBD' },
                    { name: '🍞 BREAD - ขนมปังอบชีส', value: 'BREAD' },
                    { name: '🥇 GOLD - ทองคำไทย', value: 'GOLD' },
                    { name: '🏦 DBANK - ธนาคารดิจิทัล', value: 'DBANK' },
                    { name: '🌾 FARM - เกษตรไทย', value: 'FARM' },
                    { name: '💻 TECH - TechBot Inc', value: 'TECH' },
                )))
        .addSubcommand(sub => sub
            .setName('buy')
            .setDescription('ซื้อหุ้น')
            .addStringOption(opt => opt
                .setName('symbol')
                .setDescription('ชื่อย่อหุ้น')
                .setRequired(true)
                .addChoices(
                    { name: '🤖 SKBD - Skibidi Corp', value: 'SKBD' },
                    { name: '🍞 BREAD - ขนมปังอบชีส', value: 'BREAD' },
                    { name: '🥇 GOLD - ทองคำไทย', value: 'GOLD' },
                    { name: '🏦 DBANK - ธนาคารดิจิทัล', value: 'DBANK' },
                    { name: '🌾 FARM - เกษตรไทย', value: 'FARM' },
                    { name: '💻 TECH - TechBot Inc', value: 'TECH' },
                ))
            .addIntegerOption(opt => opt.setName('amount').setDescription('จำนวนหุ้นที่ต้องการซื้อ').setRequired(true).setMinValue(1)))
        .addSubcommand(sub => sub
            .setName('sell')
            .setDescription('ขายหุ้น')
            .addStringOption(opt => opt
                .setName('symbol')
                .setDescription('ชื่อย่อหุ้น')
                .setRequired(true)
                .addChoices(
                    { name: '🤖 SKBD - Skibidi Corp', value: 'SKBD' },
                    { name: '🍞 BREAD - ขนมปังอบชีส', value: 'BREAD' },
                    { name: '🥇 GOLD - ทองคำไทย', value: 'GOLD' },
                    { name: '🏦 DBANK - ธนาคารดิจิทัล', value: 'DBANK' },
                    { name: '🌾 FARM - เกษตรไทย', value: 'FARM' },
                    { name: '💻 TECH - TechBot Inc', value: 'TECH' },
                ))
            .addIntegerOption(opt => opt.setName('amount').setDescription('จำนวนหุ้นที่ต้องการขาย').setRequired(true).setMinValue(1)))
        .addSubcommand(sub => sub
            .setName('portfolio')
            .setDescription('ดูพอร์ตหุ้นของคุณ')),

    new SlashCommandBuilder()
        .setName('setting')
        .setDescription('ตั้งค่าโปรไฟล์และระบบต่างๆ')
        .addSubcommandGroup(group => group
            .setName('profile')
            .setDescription('ตั้งค่าโปรไฟล์')
            .addSubcommand(sub => sub
                .setName('bio')
                .setDescription('ตั้งค่าคำอธิบายโปรไฟล์')
                .addStringOption(opt => opt.setName('text').setDescription('ข้อความ bio (สูงสุด 100 ตัวอักษร)').setRequired(true).setMaxLength(100)))
            .addSubcommand(sub => sub
                .setName('title')
                .setDescription('ตั้งค่าตำแหน่ง/สถานะบนโปรไฟล์')
                .addStringOption(opt => opt.setName('text').setDescription('ตำแหน่งของคุณ เช่น 👑 เจ้าของเซิร์ฟ').setRequired(true).setMaxLength(50)))
            .addSubcommand(sub => sub
                .setName('color')
                .setDescription('ตั้งค่าสีกรอบ Embed โปรไฟล์')
                .addStringOption(opt => opt
                    .setName('color')
                    .setDescription('เลือกสี')
                    .setRequired(true)
                    .addChoices(
                        { name: '🔵 น้ำเงิน (ค่าเริ่มต้น)', value: '5865f2' },
                        { name: '🔴 แดง', value: 'ed4245' },
                        { name: '🟢 เขียว', value: '57f287' },
                        { name: '🟡 เหลือง/ทอง', value: 'fee75c' },
                        { name: '🟠 ส้ม', value: 'e67e22' },
                        { name: '🟣 ม่วง', value: '9b59b6' },
                        { name: '🩷 ชมพู', value: 'eb459e' },
                        { name: '⚫ ดำ', value: '2c2f33' },
                        { name: '⬜ ขาว', value: 'ffffff' },
                    )))
            .addSubcommand(sub => sub
                .setName('banner')
                .setDescription('ตั้งค่าข้อความ footer ของโปรไฟล์')
                .addStringOption(opt => opt.setName('text').setDescription('ข้อความ footer').setRequired(true).setMaxLength(50))))
        .addSubcommand(sub => sub
            .setName('pin')
            .setDescription('ปักหมุดข้อความในช่องบ้านหรือร้านค้าของคุณ')
            .addStringOption(opt => opt.setName('message').setDescription('ข้อความที่จะปักหมุด').setRequired(true))
            .addStringOption(opt => opt
                .setName('where')
                .setDescription('ปักหมุดในช่องไหน')
                .setRequired(true)
                .addChoices(
                    { name: '🏠 บ้าน', value: 'home' },
                    { name: '🏪 ร้านค้า', value: 'shop' },
                )))
        .addSubcommand(sub => sub
            .setName('view')
            .setDescription('ดูการตั้งค่าปัจจุบันของคุณ')),
];

async function registerCommands() {
    const rest = new REST({ version: '10' }).setToken(TOKEN);
    try {
        console.log('กำลังลงทะเบียน slash commands...');
        await rest.put(Routes.applicationCommands(CLIENT_ID), {
            body: commands.map(c => c.toJSON()),
        });
        console.log('ลงทะเบียน slash commands สำเร็จ!');
    } catch (err) {
        console.error('ลงทะเบียน commands ล้มเหลว:', err);
    }
}

client.once('ready', async () => {
    console.log(`บอทออนไลน์แล้ว: ${client.user.tag}`);
    await registerCommands();
    setInterval(updateStockPrices, 5 * 60 * 1000);
    console.log('ระบบหุ้น: อัปเดตราคาทุก 5 นาที');
});

client.on('interactionCreate', async interaction => {
    if (!interaction.isChatInputCommand()) return;

    const { commandName, user } = interaction;

    if (commandName === 'login') {
        const userData = getUser(user.id);
        if (userData.loggedIn) {
            const embed = new EmbedBuilder()
                .setColor(0xffcc00)
                .setTitle('✅ เข้าสู่ระบบแล้ว')
                .setDescription(`คุณ ${user.username} เข้าสู่ระบบอยู่แล้วครับ!`);
            return interaction.reply({ embeds: [embed], ephemeral: true });
        }
        updateUser(user.id, { loggedIn: true, balance: 100 });
        const embed = new EmbedBuilder()
            .setColor(0x00cc66)
            .setTitle('🎉 เข้าสู่ระบบสำเร็จ!')
            .setDescription(`ยินดีต้อนรับ **${user.username}**!\nคุณได้รับเงินเริ่มต้น **100 บาท** 🎁`)
            .addFields(
                { name: '💰 ยอดเงิน', value: '100 บาท', inline: true },
                { name: '🏦 เงินในธนาคาร', value: '0 บาท', inline: true }
            );
        return interaction.reply({ embeds: [embed] });
    }

    if (commandName === 'balance') {
        if (!requireLogin(interaction)) return;
        const userData = getUser(user.id);
        const embed = new EmbedBuilder()
            .setColor(0x0099ff)
            .setTitle(`💳 ยอดเงินของ ${user.username}`)
            .addFields(
                { name: '💵 กระเป๋าตังค์', value: `${userData.balance.toLocaleString()} บาท`, inline: true },
                { name: '🏦 เงินในธนาคาร (deploysit)', value: `${userData.deposited.toLocaleString()} บาท`, inline: true },
                { name: '💎 รวมทั้งหมด', value: `${(userData.balance + userData.deposited).toLocaleString()} บาท`, inline: false }
            )
            .setTimestamp();
        return interaction.reply({ embeds: [embed] });
    }

    if (commandName === 'work') {
        if (!requireLogin(interaction)) return;
        const userData = getUser(user.id);
        const now = Date.now();
        const cooldown = 30 * 60 * 1000;

        if (userData.lastWork && now - userData.lastWork < cooldown) {
            const remaining = Math.ceil((cooldown - (now - userData.lastWork)) / 60000);
            const embed = new EmbedBuilder()
                .setColor(0xff6600)
                .setTitle('⏳ ยังทำงานไม่ได้')
                .setDescription(`คุณเพิ่งทำงานไปแล้ว กรุณารอ **${remaining} นาที** อีกครั้ง`);
            return interaction.reply({ embeds: [embed], ephemeral: true });
        }

        const earned = Math.floor(Math.random() * 451) + 50;
        const newBalance = userData.balance + earned;
        updateUser(user.id, { balance: newBalance, lastWork: now });

        const jobs = ['🔨 ช่างก่อสร้าง', '🍳 พ่อครัว', '🚗 คนขับรถ', '💻 โปรแกรมเมอร์', '📦 คนส่งของ', '🌾 เกษตรกร'];
        const job = jobs[Math.floor(Math.random() * jobs.length)];

        const embed = new EmbedBuilder()
            .setColor(0x00cc66)
            .setTitle('💼 ทำงานสำเร็จ!')
            .setDescription(`คุณทำงานเป็น **${job}** และได้รับ **${earned.toLocaleString()} บาท**!`)
            .addFields({ name: '💰 ยอดเงินปัจจุบัน', value: `${newBalance.toLocaleString()} บาท`, inline: true });
        return interaction.reply({ embeds: [embed] });
    }

    if (commandName === 'give') {
        if (!requireLogin(interaction)) return;
        const target = interaction.options.getUser('user');
        const amount = interaction.options.getInteger('amount');
        const senderData = getUser(user.id);
        const targetData = getUser(target.id);

        if (target.id === user.id) {
            return interaction.reply({ content: '❌ ไม่สามารถโอนเงินให้ตัวเองได้!', ephemeral: true });
        }
        if (!targetData.loggedIn) {
            return interaction.reply({ content: `❌ ${target.username} ยังไม่ได้เข้าสู่ระบบ!`, ephemeral: true });
        }
        if (senderData.balance < amount) {
            return interaction.reply({ content: `❌ เงินไม่พอ! คุณมีแค่ **${senderData.balance.toLocaleString()} บาท**`, ephemeral: true });
        }

        updateUser(user.id, { balance: senderData.balance - amount });
        updateUser(target.id, { balance: targetData.balance + amount });

        const embed = new EmbedBuilder()
            .setColor(0x00cc66)
            .setTitle('💸 โอนเงินสำเร็จ!')
            .addFields(
                { name: '📤 ผู้โอน', value: user.username, inline: true },
                { name: '📥 ผู้รับ', value: target.username, inline: true },
                { name: '💵 จำนวน', value: `${amount.toLocaleString()} บาท`, inline: false }
            );
        return interaction.reply({ embeds: [embed] });
    }

    if (commandName === 'deploysit') {
        if (!requireLogin(interaction)) return;
        const amount = interaction.options.getInteger('amount');
        const userData = getUser(user.id);

        if (userData.balance < amount) {
            return interaction.reply({ content: `❌ เงินไม่พอ! คุณมีแค่ **${userData.balance.toLocaleString()} บาท**`, ephemeral: true });
        }

        const newBalance = userData.balance - amount;
        const newDeposited = userData.deposited + amount;
        updateUser(user.id, { balance: newBalance, deposited: newDeposited });

        const embed = new EmbedBuilder()
            .setColor(0x0099ff)
            .setTitle('🏦 ฝากเงินสำเร็จ!')
            .addFields(
                { name: '💵 ฝากเข้า deploysit', value: `${amount.toLocaleString()} บาท`, inline: true },
                { name: '🏦 เงินในธนาคารทั้งหมด', value: `${newDeposited.toLocaleString()} บาท`, inline: true },
                { name: '💰 เงินในกระเป๋า', value: `${newBalance.toLocaleString()} บาท`, inline: true }
            );
        await interaction.reply({ embeds: [embed] });

        const config = loadConfig();
        const guildId = interaction.guildId;
        if (config[guildId]?.depositChannelId) {
            try {
                const depositChannel = await client.channels.fetch(config[guildId].depositChannelId);
                const announceEmbed = new EmbedBuilder()
                    .setColor(0x0099ff)
                    .setTitle('🏦 มีการฝากเงิน!')
                    .setDescription(`<@${user.id}> ได้ฝากเงินเข้าธนาคาร`)
                    .addFields(
                        { name: '👤 ผู้ฝาก', value: user.username, inline: true },
                        { name: '💵 จำนวน', value: `${amount.toLocaleString()} บาท`, inline: true },
                        { name: '🏦 ยอดรวมในธนาคาร', value: `${newDeposited.toLocaleString()} บาท`, inline: true }
                    )
                    .setTimestamp();
                await depositChannel.send({ embeds: [announceEmbed] });
            } catch (e) {
                console.error('ส่งประกาศฝากเงินไม่ได้:', e.message);
            }
        }
        return;
    }

    if (commandName === 'withdraw') {
        if (!requireLogin(interaction)) return;
        const amount = interaction.options.getInteger('amount');
        const userData = getUser(user.id);

        if (userData.deposited < amount) {
            return interaction.reply({ content: `❌ เงินในธนาคารไม่พอ! คุณมีแค่ **${userData.deposited.toLocaleString()} บาท**`, ephemeral: true });
        }

        updateUser(user.id, {
            balance: userData.balance + amount,
            deposited: userData.deposited - amount,
        });

        const embed = new EmbedBuilder()
            .setColor(0x00cc66)
            .setTitle('💰 ถอนเงินสำเร็จ!')
            .addFields(
                { name: '🏦 ถอนจาก deploysit', value: `${amount.toLocaleString()} บาท`, inline: true },
                { name: '💵 เงินในกระเป๋า', value: `${(userData.balance + amount).toLocaleString()} บาท`, inline: true },
                { name: '🏦 เงินในธนาคารคงเหลือ', value: `${(userData.deposited - amount).toLocaleString()} บาท`, inline: true }
            );
        return interaction.reply({ embeds: [embed] });
    }

    if (commandName === 'newshop') {
        if (!requireLogin(interaction)) return;
        const name = interaction.options.getString('name');
        const userData = getUser(user.id);
        const SHOP_COST = 500;

        if (userData.shop) {
            return interaction.reply({ content: `❌ คุณมีร้านค้าอยู่แล้ว: **${userData.shop}**`, ephemeral: true });
        }
        if (userData.balance < SHOP_COST) {
            return interaction.reply({ content: `❌ เงินไม่พอ! ต้องใช้ **${SHOP_COST} บาท** (คุณมี ${userData.balance} บาท)`, ephemeral: true });
        }

        updateUser(user.id, { shop: name, shopOpen: false, balance: userData.balance - SHOP_COST });

        let channelMention = '';
        try {
            const category = await getOrCreateCategory(interaction.guild, '🏪 ร้านค้า');
            const channelName = sanitizeChannelName(`ร้าน-${name}`);
            const shopChannel = await interaction.guild.channels.create({
                name: channelName,
                type: ChannelType.GuildText,
                parent: category.id,
                topic: `ร้านค้าของ ${user.username} | ${name}`,
                permissionOverwrites: [
                    { id: interaction.guild.roles.everyone, allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.ReadMessageHistory] },
                ],
            });
            channelMention = `\n📢 ช่องร้านค้า: <#${shopChannel.id}>`;
            updateUser(user.id, { shopChannelId: shopChannel.id });
            await shopChannel.send({
                embeds: [new EmbedBuilder()
                    .setColor(0xff9900)
                    .setTitle(`🏪 ยินดีต้อนรับสู่ร้าน ${name}!`)
                    .setDescription(`ร้านค้าของ <@${user.id}>\nใช้ช่องนี้สำหรับพูดคุยและประกาศสินค้าได้เลยครับ`)
                    .setTimestamp()
                ],
            });
        } catch (e) {
            console.error('สร้างช่องร้านค้าไม่ได้:', e.message);
        }

        const embed = new EmbedBuilder()
            .setColor(0xff9900)
            .setTitle('🏪 เปิดร้านค้าใหม่สำเร็จ!')
            .addFields(
                { name: '🏪 ชื่อร้าน', value: name, inline: true },
                { name: '📊 สถานะ', value: '🔴 ปิดอยู่', inline: true },
                { name: '💵 ค่าใช้จ่าย', value: `${SHOP_COST} บาท`, inline: true }
            )
            .setDescription(`ใช้ \`/openshop\` เพื่อเปิดร้านค้าของคุณ${channelMention}`);
        return interaction.reply({ embeds: [embed] });
    }

    if (commandName === 'openshop') {
        if (!requireLogin(interaction)) return;
        const userData = getUser(user.id);

        if (!userData.shop) {
            return interaction.reply({ content: '❌ คุณยังไม่มีร้านค้า! ใช้ `/newshop` เพื่อสร้างร้าน', ephemeral: true });
        }
        if (userData.shopOpen) {
            return interaction.reply({ content: '❌ ร้านของคุณเปิดอยู่แล้ว!', ephemeral: true });
        }

        updateUser(user.id, { shopOpen: true });

        const embed = new EmbedBuilder()
            .setColor(0x00cc66)
            .setTitle('🟢 เปิดร้านสำเร็จ!')
            .setDescription(`ร้าน **${userData.shop}** เปิดให้บริการแล้ว!`);
        return interaction.reply({ embeds: [embed] });
    }

    if (commandName === 'closeshop') {
        if (!requireLogin(interaction)) return;
        const userData = getUser(user.id);

        if (!userData.shop) {
            return interaction.reply({ content: '❌ คุณยังไม่มีร้านค้า!', ephemeral: true });
        }
        if (!userData.shopOpen) {
            return interaction.reply({ content: '❌ ร้านของคุณปิดอยู่แล้ว!', ephemeral: true });
        }

        updateUser(user.id, { shopOpen: false });

        const embed = new EmbedBuilder()
            .setColor(0xff0000)
            .setTitle('🔴 ปิดร้านสำเร็จ!')
            .setDescription(`ร้าน **${userData.shop}** ปิดแล้ว`);
        return interaction.reply({ embeds: [embed] });
    }

    if (commandName === 'newhome') {
        if (!requireLogin(interaction)) return;
        const name = interaction.options.getString('name');
        const userData = getUser(user.id);
        const HOME_COST = 1000;

        if (userData.home) {
            return interaction.reply({ content: `❌ คุณมีบ้านอยู่แล้ว: **${userData.home}**`, ephemeral: true });
        }
        if (userData.balance < HOME_COST) {
            return interaction.reply({ content: `❌ เงินไม่พอ! ต้องใช้ **${HOME_COST} บาท** (คุณมี ${userData.balance} บาท)`, ephemeral: true });
        }

        updateUser(user.id, { home: name, balance: userData.balance - HOME_COST });

        let homeChannelMention = '';
        try {
            const category = await getOrCreateCategory(interaction.guild, '🏠 บ้าน');
            const channelName = sanitizeChannelName(`บ้าน-${name}`);
            const homeChannel = await interaction.guild.channels.create({
                name: channelName,
                type: ChannelType.GuildText,
                parent: category.id,
                topic: `บ้านของ ${user.username} | ${name}`,
                permissionOverwrites: [
                    { id: interaction.guild.roles.everyone, deny: [PermissionFlagsBits.ViewChannel] },
                    { id: user.id, allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.ReadMessageHistory] },
                ],
            });
            homeChannelMention = `\n🏠 ช่องบ้านของคุณ: <#${homeChannel.id}>`;
            updateUser(user.id, { homeChannelId: homeChannel.id });
            await homeChannel.send({
                embeds: [new EmbedBuilder()
                    .setColor(0x9933ff)
                    .setTitle(`🏠 ยินดีต้อนรับสู่บ้าน ${name}!`)
                    .setDescription(`นี่คือช่องส่วนตัวของ <@${user.id}>\nมีแค่คุณเท่านั้นที่เห็นช่องนี้ครับ 🔒`)
                    .setTimestamp()
                ],
            });
        } catch (e) {
            console.error('สร้างช่องบ้านไม่ได้:', e.message);
        }

        const embed = new EmbedBuilder()
            .setColor(0x9933ff)
            .setTitle('🏠 ซื้อบ้านสำเร็จ!')
            .addFields(
                { name: '🏠 ชื่อบ้าน', value: name, inline: true },
                { name: '💵 ราคา', value: `${HOME_COST} บาท`, inline: true },
                { name: '💰 เงินคงเหลือ', value: `${(userData.balance - HOME_COST).toLocaleString()} บาท`, inline: true }
            )
            .setDescription(`${homeChannelMention}`);
        return interaction.reply({ embeds: [embed] });
    }

    if (commandName === 'qrscan') {
        if (!requireLogin(interaction)) return;
        await interaction.deferReply();

        const userData = getUser(user.id);
        const qrData = JSON.stringify({
            userId: user.id,
            username: user.username,
            type: 'payment',
        });

        const qrPath = `./qr_${user.id}.png`;
        await QRCode.toFile(qrPath, qrData, { width: 300, margin: 2 });

        const attachment = new AttachmentBuilder(qrPath, { name: 'qrcode.png' });

        const embed = new EmbedBuilder()
            .setColor(0x0099ff)
            .setTitle('📲 QR Code ของคุณ')
            .setDescription(`**${user.username}** - ให้คนอื่นใช้คำสั่ง /scanqr แล้วอัปโหลดรูปนี้เพื่อโอนเงินให้คุณ`)
            .addFields({ name: '💵 ยอดเงินปัจจุบัน', value: `${userData.balance.toLocaleString()} บาท`, inline: true })
            .setImage('attachment://qrcode.png')
            .setTimestamp();

        await interaction.editReply({ embeds: [embed], files: [attachment] });

        setTimeout(() => {
            if (fs.existsSync(qrPath)) fs.unlinkSync(qrPath);
        }, 10000);
        return;
    }

    if (commandName === 'scanqr') {
        if (!requireLogin(interaction)) return;
        await interaction.deferReply();

        const attachment = interaction.options.getAttachment('qr');
        const amount = interaction.options.getInteger('amount');

        if (!attachment.contentType?.startsWith('image/')) {
            return interaction.editReply({ content: '❌ กรุณาอัปโหลดไฟล์รูปภาพเท่านั้น!' });
        }

        try {
            const imgBuffer = await downloadImage(attachment.url);
            const image = await Jimp.read(imgBuffer);
            const { data, width, height } = image.bitmap;
            const code = jsQR(data, width, height);

            if (!code) {
                return interaction.editReply({ content: '❌ แสกน QR Code ไม่ได้ กรุณาลองใช้รูปที่ชัดกว่านี้!' });
            }

            let qrPayload;
            try {
                qrPayload = JSON.parse(code.data);
            } catch {
                return interaction.editReply({ content: '❌ QR Code นี้ไม่ใช่ QR ของระบบ!' });
            }

            if (qrPayload.type !== 'payment' || !qrPayload.userId) {
                return interaction.editReply({ content: '❌ QR Code นี้ไม่ใช่ QR สำหรับรับเงิน!' });
            }

            if (qrPayload.userId === user.id) {
                return interaction.editReply({ content: '❌ ไม่สามารถโอนเงินให้ตัวเองได้!' });
            }

            const senderData = getUser(user.id);
            const receiverData = getUser(qrPayload.userId);

            if (!receiverData.loggedIn) {
                return interaction.editReply({ content: `❌ เจ้าของ QR Code ยังไม่ได้เข้าสู่ระบบ!` });
            }
            if (senderData.balance < amount) {
                return interaction.editReply({ content: `❌ เงินไม่พอ! คุณมีแค่ **${senderData.balance.toLocaleString()} บาท**` });
            }

            updateUser(user.id, { balance: senderData.balance - amount });
            updateUser(qrPayload.userId, { balance: receiverData.balance + amount });

            const successEmbed = new EmbedBuilder()
                .setColor(0x00cc66)
                .setTitle('✅ สแกน QR และโอนเงินสำเร็จ!')
                .addFields(
                    { name: '📤 ผู้โอน', value: user.username, inline: true },
                    { name: '📥 ผู้รับ', value: qrPayload.username, inline: true },
                    { name: '💵 จำนวน', value: `${amount.toLocaleString()} บาท`, inline: false },
                    { name: '💰 ยอดเงินคงเหลือ', value: `${(senderData.balance - amount).toLocaleString()} บาท`, inline: true }
                )
                .setTimestamp();

            await interaction.editReply({ embeds: [successEmbed] });

            try {
                const receiver = await client.users.fetch(qrPayload.userId);
                const now = new Date();
                const timeStr = now.toLocaleString('th-TH', { timeZone: 'Asia/Bangkok' });

                const dmEmbed = new EmbedBuilder()
                    .setColor(0x00cc66)
                    .setTitle('💰 เงินเข้าแล้ว! — สลิปการโอนเงิน')
                    .setDescription('🧾 **สลิปการชำระเงิน**')
                    .addFields(
                        { name: '📤 ผู้โอน', value: user.username, inline: true },
                        { name: '📥 ผู้รับ', value: qrPayload.username, inline: true },
                        { name: '💵 จำนวนที่ได้รับ', value: `${amount.toLocaleString()} บาท`, inline: false },
                        { name: '🏦 ยอดเงินใหม่', value: `${(receiverData.balance + amount).toLocaleString()} บาท`, inline: true },
                        { name: '🕐 เวลา', value: timeStr, inline: true }
                    )
                    .setImage('attachment://slip.png')
                    .setFooter({ text: 'ระบบชำระเงินอัตโนมัติ' })
                    .setTimestamp();

                const slipBuffer = await downloadImage(attachment.url);
                const slipAttachment = new AttachmentBuilder(slipBuffer, { name: 'slip.png' });

                await receiver.send({ embeds: [dmEmbed], files: [slipAttachment] });
            } catch (e) {
                console.error('ส่ง DM ไม่ได้:', e.message);
            }

        } catch (err) {
            console.error('scanqr error:', err);
            return interaction.editReply({ content: '❌ เกิดข้อผิดพลาดในการแสกน QR Code กรุณาลองใหม่!' });
        }
        return;
    }

    if (commandName === 'setdeposit') {
        const channel = interaction.options.getChannel('channel');
        const config = loadConfig();
        const guildId = interaction.guildId;

        if (!config[guildId]) config[guildId] = {};
        config[guildId].depositChannelId = channel.id;
        saveConfig(config);

        const embed = new EmbedBuilder()
            .setColor(0x00cc66)
            .setTitle('✅ ตั้งค่าช่องประกาศสำเร็จ!')
            .setDescription(`การฝากเงินทุกครั้งจะประกาศใน <#${channel.id}>`);
        return interaction.reply({ embeds: [embed], ephemeral: true });
    }

    if (commandName === 'job') {
        const jobList = [
            { emoji: '🔨', name: 'ช่างก่อสร้าง', min: 50, max: 200, desc: 'สร้างบ้านและอาคาร' },
            { emoji: '🍳', name: 'พ่อครัว', min: 80, max: 250, desc: 'ปรุงอาหารในร้านดัง' },
            { emoji: '🚗', name: 'คนขับรถ', min: 60, max: 180, desc: 'ขับรถรับส่งผู้โดยสาร' },
            { emoji: '💻', name: 'โปรแกรมเมอร์', min: 150, max: 500, desc: 'เขียนโค้ดและพัฒนาระบบ' },
            { emoji: '📦', name: 'คนส่งของ', min: 50, max: 150, desc: 'ส่งพัสดุตามที่อยู่' },
            { emoji: '🌾', name: 'เกษตรกร', min: 70, max: 220, desc: 'เพาะปลูกและเก็บเกี่ยว' },
        ];

        const embed = new EmbedBuilder()
            .setColor(0xffcc00)
            .setTitle('💼 รายการอาชีพทั้งหมด')
            .setDescription('ใช้ `/work` เพื่อสุ่มทำงาน (คูลดาวน์ 30 นาที)\nรายได้จะสุ่มจากช่วงของแต่ละอาชีพ')
            .addFields(
                jobList.map(j => ({
                    name: `${j.emoji} ${j.name}`,
                    value: `${j.desc}\n💵 รายได้: **${j.min}–${j.max} บาท**`,
                    inline: true,
                }))
            )
            .setFooter({ text: 'อาชีพจะถูกสุ่มทุกครั้งที่ใช้ /work' });
        return interaction.reply({ embeds: [embed] });
    }

    if (commandName === 'shoplist') {
        const data = loadData();
        const openShops = Object.entries(data)
            .filter(([, u]) => u.shop && u.shopOpen)
            .map(([id, u]) => ({ id, shop: u.shop }));

        const embed = new EmbedBuilder()
            .setColor(0xff9900)
            .setTitle('🏪 ร้านค้าที่เปิดอยู่ทั้งหมด');

        if (openShops.length === 0) {
            embed.setDescription('ยังไม่มีร้านค้าที่เปิดอยู่ในขณะนี้');
        } else {
            embed.setDescription(`มีร้านค้าเปิดอยู่ทั้งหมด **${openShops.length} ร้าน**`);
            embed.addFields(
                openShops.map((s, i) => ({
                    name: `${i + 1}. 🏪 ${s.shop}`,
                    value: `เจ้าของ: <@${s.id}>`,
                    inline: true,
                }))
            );
        }
        embed.setTimestamp();
        return interaction.reply({ embeds: [embed] });
    }

    if (commandName === 'profile') {
        const target = interaction.options.getUser('user') || user;
        const userData = getUser(target.id);

        if (!userData.loggedIn) {
            return interaction.reply({ content: `❌ **${target.username}** ยังไม่ได้เข้าสู่ระบบ!`, ephemeral: true });
        }

        const s = userData.settings || {};
        const embedColor = s.color ? parseInt(s.color, 16) : 0x5865f2;
        const totalWealth = userData.balance + userData.deposited;
        const shopStatus = userData.shop
            ? `${userData.shopOpen ? '🟢' : '🔴'} ${userData.shop}`
            : '❌ ยังไม่มีร้าน';
        const homeStatus = userData.home || '❌ ยังไม่มีบ้าน';

        let workStatus = '✅ พร้อมทำงาน';
        if (userData.lastWork) {
            const remaining = 30 * 60 * 1000 - (Date.now() - userData.lastWork);
            if (remaining > 0) workStatus = `⏳ อีก ${Math.ceil(remaining / 60000)} นาที`;
        }

        const titleText = s.title ? `${s.title}  |  👤 ${target.username}` : `👤 โปรไฟล์ของ ${target.username}`;
        const footerText = s.banner ? s.banner : `ID: ${target.id}`;

        const embed = new EmbedBuilder()
            .setColor(embedColor)
            .setTitle(titleText)
            .setThumbnail(target.displayAvatarURL({ size: 256 }))
            .setFooter({ text: footerText })
            .setTimestamp();

        if (s.bio) embed.setDescription(`> ${s.bio}`);

        embed.addFields(
            { name: '💵 เงินในกระเป๋า', value: `${userData.balance.toLocaleString()} บาท`, inline: true },
            { name: '🏦 เงินในธนาคาร', value: `${userData.deposited.toLocaleString()} บาท`, inline: true },
            { name: '💎 ทรัพย์สินรวม', value: `${totalWealth.toLocaleString()} บาท`, inline: true },
            { name: '🏪 ร้านค้า', value: shopStatus, inline: true },
            { name: '🏠 บ้าน', value: homeStatus, inline: true },
            { name: '💼 สถานะงาน', value: workStatus, inline: true },
        );

        return interaction.reply({ embeds: [embed] });
    }

    if (commandName === 'setting') {
        if (!requireLogin(interaction)) return;

        const sub = interaction.options.getSubcommand(false);
        const group = interaction.options.getSubcommandGroup(false);
        const userData = getUser(user.id);
        const settings = userData.settings || {};

        if (group === 'profile') {
            if (sub === 'bio') {
                const text = interaction.options.getString('text');
                settings.bio = text;
                updateUser(user.id, { settings });
                const embed = new EmbedBuilder()
                    .setColor(parseInt(settings.color || '5865f2', 16))
                    .setTitle('✅ ตั้งค่า Bio สำเร็จ!')
                    .addFields({ name: '📝 Bio ใหม่', value: `> ${text}` });
                return interaction.reply({ embeds: [embed], ephemeral: true });
            }

            if (sub === 'title') {
                const text = interaction.options.getString('text');
                settings.title = text;
                updateUser(user.id, { settings });
                const embed = new EmbedBuilder()
                    .setColor(parseInt(settings.color || '5865f2', 16))
                    .setTitle('✅ ตั้งค่าตำแหน่งสำเร็จ!')
                    .addFields({ name: '🏷️ ตำแหน่งใหม่', value: text });
                return interaction.reply({ embeds: [embed], ephemeral: true });
            }

            if (sub === 'color') {
                const color = interaction.options.getString('color');
                settings.color = color;
                updateUser(user.id, { settings });
                const colorNames = {
                    '5865f2': '🔵 น้ำเงิน', 'ed4245': '🔴 แดง', '57f287': '🟢 เขียว',
                    'fee75c': '🟡 เหลือง/ทอง', 'e67e22': '🟠 ส้ม', '9b59b6': '🟣 ม่วง',
                    'eb459e': '🩷 ชมพู', '2c2f33': '⚫ ดำ', 'ffffff': '⬜ ขาว',
                };
                const embed = new EmbedBuilder()
                    .setColor(parseInt(color, 16))
                    .setTitle('✅ ตั้งค่าสี Embed สำเร็จ!')
                    .setDescription(`สีโปรไฟล์ของคุณเปลี่ยนเป็น **${colorNames[color]}** แล้ว\nลองดูที่ \`/profile\` ได้เลย!`);
                return interaction.reply({ embeds: [embed], ephemeral: true });
            }

            if (sub === 'banner') {
                const text = interaction.options.getString('text');
                settings.banner = text;
                updateUser(user.id, { settings });
                const embed = new EmbedBuilder()
                    .setColor(parseInt(settings.color || '5865f2', 16))
                    .setTitle('✅ ตั้งค่า Footer สำเร็จ!')
                    .setFooter({ text });
                return interaction.reply({ embeds: [embed], ephemeral: true });
            }
        }

        if (sub === 'pin') {
            const message = interaction.options.getString('message');
            const where = interaction.options.getString('where');

            const channelId = where === 'home' ? userData.homeChannelId : userData.shopChannelId;
            const label = where === 'home' ? '🏠 บ้าน' : '🏪 ร้านค้า';

            if (!channelId) {
                return interaction.reply({ content: `❌ คุณยังไม่มีช่อง${label}! ต้องสร้างก่อนนะครับ`, ephemeral: true });
            }

            try {
                const channel = await client.channels.fetch(channelId);
                const pinEmbed = new EmbedBuilder()
                    .setColor(parseInt(settings.color || '5865f2', 16))
                    .setTitle(`📌 ข้อความสำคัญจาก ${user.username}`)
                    .setDescription(message)
                    .setTimestamp();
                const sent = await channel.send({ embeds: [pinEmbed] });
                await sent.pin();

                const embed = new EmbedBuilder()
                    .setColor(0x00cc66)
                    .setTitle('📌 ปักหมุดสำเร็จ!')
                    .setDescription(`ข้อความถูกปักหมุดในช่อง ${label} แล้ว`)
                    .addFields({ name: '💬 ข้อความ', value: message });
                return interaction.reply({ embeds: [embed], ephemeral: true });
            } catch (e) {
                console.error('pin error:', e.message);
                return interaction.reply({ content: '❌ ปักหมุดไม่ได้ บอทต้องมีสิทธิ์ Manage Messages ในช่องนั้นด้วยครับ', ephemeral: true });
            }
        }

        if (sub === 'view') {
            const s2 = userData.settings || {};
            const colorNames = {
                '5865f2': '🔵 น้ำเงิน', 'ed4245': '🔴 แดง', '57f287': '🟢 เขียว',
                'fee75c': '🟡 เหลือง/ทอง', 'e67e22': '🟠 ส้ม', '9b59b6': '🟣 ม่วง',
                'eb459e': '🩷 ชมพู', '2c2f33': '⚫ ดำ', 'ffffff': '⬜ ขาว',
            };
            const embed = new EmbedBuilder()
                .setColor(parseInt(s2.color || '5865f2', 16))
                .setTitle('⚙️ การตั้งค่าปัจจุบันของคุณ')
                .addFields(
                    { name: '🏷️ ตำแหน่ง/Title', value: s2.title || '_(ยังไม่ตั้งค่า)_', inline: true },
                    { name: '🎨 สี Embed', value: colorNames[s2.color] || '🔵 น้ำเงิน (ค่าเริ่มต้น)', inline: true },
                    { name: '📝 Bio', value: s2.bio ? `> ${s2.bio}` : '_(ยังไม่ตั้งค่า)_', inline: false },
                    { name: '🔖 Footer/Banner', value: s2.banner || '_(ยังไม่ตั้งค่า)_', inline: false },
                )
                .setFooter({ text: 'ใช้ /setting profile ... เพื่อแก้ไขได้เลย' });
            return interaction.reply({ embeds: [embed], ephemeral: true });
        }
    }

    if (commandName === 'help') {
        const embed = new EmbedBuilder()
            .setColor(0x5865f2)
            .setTitle('📖 คำสั่งทั้งหมดของบอท')
            .setDescription('⚠️ ต้องใช้ `/login` ก่อนถึงจะใช้คำสั่งอื่นได้!')
            .addFields(
                {
                    name: '🔐 ระบบบัญชี',
                    value: [
                        '`/login` — เข้าสู่ระบบ / ลงทะเบียน (รับ 100 บาทฟรี)',
                        '`/balance` — ดูยอดเงินในกระเป๋าและธนาคาร',
                    ].join('\n'),
                },
                {
                    name: '💼 หาเงิน',
                    value: [
                        '`/work` — ทำงานรับเงิน 50–500 บาท (คูลดาวน์ 30 นาที)',
                        '`/job` — ดูรายการอาชีพและรายได้ทั้งหมด',
                    ].join('\n'),
                },
                {
                    name: '💸 โอนเงิน',
                    value: [
                        '`/give @user จำนวน` — โอนเงินให้ผู้อื่น',
                        '`/qrscan` — สร้าง QR Code ของคุณสำหรับรับเงิน',
                        '`/scanqr` — แสกน QR Code + อัปโหลดรูป + ใส่จำนวน เพื่อโอนเงิน',
                    ].join('\n'),
                },
                {
                    name: '🏦 ธนาคาร (deploysit)',
                    value: [
                        '`/deploysit จำนวน` — ฝากเงินเข้าธนาคาร',
                        '`/withdraw จำนวน` — ถอนเงินจากธนาคาร',
                    ].join('\n'),
                },
                {
                    name: '🏪 ร้านค้า',
                    value: [
                        '`/newshop ชื่อร้าน` — เปิดร้านค้าใหม่ (ค่าใช้จ่าย 500 บาท)',
                        '`/openshop` — เปิดร้าน',
                        '`/closeshop` — ปิดร้าน',
                        '`/shoplist` — ดูร้านค้าที่เปิดอยู่ทั้งหมด',
                    ].join('\n'),
                },
                {
                    name: '🏠 บ้าน',
                    value: '`/newhome ชื่อบ้าน` — ซื้อบ้านใหม่ (ค่าใช้จ่าย 1,000 บาท)',
                },
                {
                    name: '⚙️ แอดมิน',
                    value: '`/setdeposit #ช่อง` — ตั้งช่องประกาศการฝากเงิน',
                }
            )
            .setFooter({ text: 'หลังโอนเงินผ่าน QR ผู้รับจะได้รับ DM พร้อมสลิปอัตโนมัติ' })
            .setTimestamp();
        return interaction.reply({ embeds: [embed] });
    }

    if (commandName === 'invite') {
        if (!requireLogin(interaction)) return;
        const target = interaction.options.getUser('user');
        const userData = getUser(user.id);

        if (target.id === user.id) {
            return interaction.reply({ content: '❌ ไม่สามารถเชิญตัวเองได้!', ephemeral: true });
        }
        if (!userData.homeChannelId) {
            return interaction.reply({ content: '❌ คุณยังไม่มีบ้าน! ใช้ `/newhome` เพื่อซื้อบ้านก่อน', ephemeral: true });
        }

        try {
            const homeChannel = await client.channels.fetch(userData.homeChannelId);
            await homeChannel.permissionOverwrites.edit(target.id, {
                [PermissionFlagsBits.ViewChannel]: true,
                [PermissionFlagsBits.SendMessages]: true,
                [PermissionFlagsBits.ReadMessageHistory]: true,
            });

            const embed = new EmbedBuilder()
                .setColor(0x00cc66)
                .setTitle('🏠 เชิญเพื่อนสำเร็จ!')
                .setDescription(`<@${target.id}> ได้รับเชิญเข้าบ้าน **${userData.home}** แล้ว!`)
                .addFields({ name: '🏠 ช่องบ้าน', value: `<#${homeChannel.id}>`, inline: true });
            await interaction.reply({ embeds: [embed] });

            await homeChannel.send({
                embeds: [new EmbedBuilder()
                    .setColor(0x00cc66)
                    .setTitle('👋 มีแขกมาเยี่ยม!')
                    .setDescription(`<@${user.id}> ได้เชิญ <@${target.id}> เข้ามาในบ้านนี้แล้ว!`)
                ],
            });
        } catch (e) {
            console.error('invite error:', e.message);
            return interaction.reply({ content: '❌ เกิดข้อผิดพลาด บางทีช่องบ้านถูกลบไปแล้ว', ephemeral: true });
        }
        return;
    }

    if (commandName === 'uninvite') {
        if (!requireLogin(interaction)) return;
        const target = interaction.options.getUser('user');
        const userData = getUser(user.id);

        if (target.id === user.id) {
            return interaction.reply({ content: '❌ ไม่สามารถเตะตัวเองได้!', ephemeral: true });
        }
        if (!userData.homeChannelId) {
            return interaction.reply({ content: '❌ คุณยังไม่มีบ้าน!', ephemeral: true });
        }

        try {
            const homeChannel = await client.channels.fetch(userData.homeChannelId);
            await homeChannel.permissionOverwrites.edit(target.id, {
                [PermissionFlagsBits.ViewChannel]: false,
                [PermissionFlagsBits.SendMessages]: false,
                [PermissionFlagsBits.ReadMessageHistory]: false,
            });

            const embed = new EmbedBuilder()
                .setColor(0xff0000)
                .setTitle('🚪 เตะออกจากบ้านสำเร็จ!')
                .setDescription(`<@${target.id}> ถูกเตะออกจากบ้าน **${userData.home}** แล้ว`);
            await interaction.reply({ embeds: [embed] });

            await homeChannel.send({
                embeds: [new EmbedBuilder()
                    .setColor(0xff0000)
                    .setDescription(`🚪 <@${target.id}> ถูกเตะออกจากบ้านนี้แล้ว`)
                ],
            });
        } catch (e) {
            console.error('uninvite error:', e.message);
            return interaction.reply({ content: '❌ เกิดข้อผิดพลาด บางทีช่องบ้านถูกลบไปแล้ว', ephemeral: true });
        }
        return;
    }

    if (commandName === 'stock') {
        if (!requireLogin(interaction)) return;

        const sub = interaction.options.getSubcommand();
        const stocks = loadStocks();

        if (sub === 'list') {
            const lines = Object.values(stocks).map(s => {
                const arrow = s.change > 0 ? '📈' : s.change < 0 ? '📉' : '➡️';
                const sign = s.change > 0 ? '+' : '';
                return `${s.emoji} **${s.symbol}** — ${s.price.toLocaleString()} บาท  ${arrow} \`${sign}${s.change}%\``;
            });
            const embed = new EmbedBuilder()
                .setColor(0x00d4aa)
                .setTitle('📊 ตลาดหุ้น')
                .setDescription(lines.join('\n'))
                .setFooter({ text: 'ราคาอัปเดตทุก 5 นาที • ซื้อขายด้วย /stock buy / sell' })
                .setTimestamp();
            return interaction.reply({ embeds: [embed] });
        }

        if (sub === 'info') {
            const sym = interaction.options.getString('symbol');
            const s = stocks[sym];
            const arrow = s.change > 0 ? '📈' : s.change < 0 ? '📉' : '➡️';
            const sign = s.change > 0 ? '+' : '';
            const chartBar = s.history.map(p => {
                const max = Math.max(...s.history);
                const min = Math.min(...s.history);
                const range = max - min || 1;
                const level = Math.round(((p - min) / range) * 4);
                return ['▁','▂','▃','▄','█'][level];
            }).join('');

            const embed = new EmbedBuilder()
                .setColor(s.change >= 0 ? 0x57f287 : 0xed4245)
                .setTitle(`${s.emoji} ${s.symbol} — ${s.name}`)
                .addFields(
                    { name: '💰 ราคาปัจจุบัน', value: `**${s.price.toLocaleString()} บาท**`, inline: true },
                    { name: `${arrow} เปลี่ยนแปลง`, value: `**${sign}${s.change}%**`, inline: true },
                    { name: '🏭 กลุ่มธุรกิจ', value: s.sector, inline: true },
                    { name: '📉 กราฟ 5 รอบล่าสุด', value: `\`${chartBar}\`  (${s.history[0]} → ${s.history[s.history.length-1]})`, inline: false },
                )
                .setFooter({ text: 'ซื้อด้วย /stock buy • ขายด้วย /stock sell' })
                .setTimestamp();
            return interaction.reply({ embeds: [embed] });
        }

        if (sub === 'buy') {
            const sym = interaction.options.getString('symbol');
            const amount = interaction.options.getInteger('amount');
            const s = stocks[sym];
            const userData = getUser(user.id);
            const totalCost = s.price * amount;

            if (userData.balance < totalCost) {
                return interaction.reply({ content: `❌ เงินไม่พอ! ต้องใช้ **${totalCost.toLocaleString()} บาท** (คุณมี ${userData.balance.toLocaleString()} บาท)`, ephemeral: true });
            }

            const portfolio = userData.portfolio || {};
            if (!portfolio[sym]) portfolio[sym] = { amount: 0, avgCost: 0 };

            const totalHeld = portfolio[sym].amount;
            const newAvg = ((portfolio[sym].avgCost * totalHeld) + totalCost) / (totalHeld + amount);
            portfolio[sym].amount += amount;
            portfolio[sym].avgCost = Math.round(newAvg);

            updateUser(user.id, { balance: userData.balance - totalCost, portfolio });
            stocks[sym].volume += amount;
            saveStocks(stocks);

            const embed = new EmbedBuilder()
                .setColor(0x57f287)
                .setTitle('✅ ซื้อหุ้นสำเร็จ!')
                .addFields(
                    { name: `${s.emoji} หุ้น`, value: `${s.symbol} — ${s.name}`, inline: true },
                    { name: '📦 จำนวน', value: `${amount} หุ้น`, inline: true },
                    { name: '💰 ราคาต่อหุ้น', value: `${s.price.toLocaleString()} บาท`, inline: true },
                    { name: '🧾 ยอดรวม', value: `${totalCost.toLocaleString()} บาท`, inline: true },
                    { name: '💵 เงินคงเหลือ', value: `${(userData.balance - totalCost).toLocaleString()} บาท`, inline: true },
                    { name: '📊 ถือทั้งหมด', value: `${portfolio[sym].amount} หุ้น (เฉลี่ย ${portfolio[sym].avgCost.toLocaleString()} บาท)`, inline: true },
                )
                .setTimestamp();
            return interaction.reply({ embeds: [embed] });
        }

        if (sub === 'sell') {
            const sym = interaction.options.getString('symbol');
            const amount = interaction.options.getInteger('amount');
            const s = stocks[sym];
            const userData = getUser(user.id);
            const portfolio = userData.portfolio || {};

            if (!portfolio[sym] || portfolio[sym].amount < amount) {
                const held = portfolio[sym]?.amount || 0;
                return interaction.reply({ content: `❌ คุณมีหุ้น ${sym} แค่ **${held} หุ้น** เท่านั้น!`, ephemeral: true });
            }

            const totalEarned = s.price * amount;
            const avgCost = portfolio[sym].avgCost;
            const profitLoss = (s.price - avgCost) * amount;
            const profitPct = (((s.price - avgCost) / avgCost) * 100).toFixed(2);

            portfolio[sym].amount -= amount;
            if (portfolio[sym].amount === 0) delete portfolio[sym];

            updateUser(user.id, { balance: userData.balance + totalEarned, portfolio });
            stocks[sym].volume += amount;
            saveStocks(stocks);

            const isProfit = profitLoss >= 0;
            const embed = new EmbedBuilder()
                .setColor(isProfit ? 0x57f287 : 0xed4245)
                .setTitle(isProfit ? '💹 ขายหุ้นกำไร!' : '📉 ขายหุ้นขาดทุน')
                .addFields(
                    { name: `${s.emoji} หุ้น`, value: `${s.symbol} — ${s.name}`, inline: true },
                    { name: '📦 จำนวนขาย', value: `${amount} หุ้น`, inline: true },
                    { name: '💰 ราคาขาย', value: `${s.price.toLocaleString()} บาท/หุ้น`, inline: true },
                    { name: '🧾 ยอดรับ', value: `${totalEarned.toLocaleString()} บาท`, inline: true },
                    { name: `${isProfit ? '📈 กำไร' : '📉 ขาดทุน'}`, value: `${isProfit ? '+' : ''}${profitLoss.toLocaleString()} บาท (${isProfit ? '+' : ''}${profitPct}%)`, inline: true },
                    { name: '💵 เงินใหม่', value: `${(userData.balance + totalEarned).toLocaleString()} บาท`, inline: true },
                )
                .setTimestamp();
            return interaction.reply({ embeds: [embed] });
        }

        if (sub === 'portfolio') {
            const userData = getUser(user.id);
            const portfolio = userData.portfolio || {};
            const keys = Object.keys(portfolio).filter(k => portfolio[k].amount > 0);

            if (keys.length === 0) {
                return interaction.reply({ content: '📭 คุณยังไม่มีหุ้นในพอร์ตเลย ใช้ `/stock buy` เพื่อซื้อหุ้นได้เลย!', ephemeral: true });
            }

            let totalValue = 0;
            let totalCost = 0;
            const lines = keys.map(sym => {
                const s = stocks[sym];
                const p = portfolio[sym];
                const value = s.price * p.amount;
                const cost = p.avgCost * p.amount;
                const pl = value - cost;
                const plPct = (((s.price - p.avgCost) / p.avgCost) * 100).toFixed(2);
                const arrow = pl >= 0 ? '📈' : '📉';
                totalValue += value;
                totalCost += cost;
                return `${s.emoji} **${sym}** x${p.amount} หุ้น | ราคา ${s.price.toLocaleString()} | มูลค่า ${value.toLocaleString()} บาท | ${arrow} ${pl >= 0 ? '+' : ''}${pl.toLocaleString()} (${pl >= 0 ? '+' : ''}${plPct}%)`;
            });

            const totalPL = totalValue - totalCost;
            const totalPLPct = ((totalPL / totalCost) * 100).toFixed(2);

            const embed = new EmbedBuilder()
                .setColor(totalPL >= 0 ? 0x57f287 : 0xed4245)
                .setTitle(`📊 พอร์ตหุ้นของ ${user.username}`)
                .setDescription(lines.join('\n'))
                .addFields(
                    { name: '💎 มูลค่าพอร์ตรวม', value: `${totalValue.toLocaleString()} บาท`, inline: true },
                    { name: `${totalPL >= 0 ? '📈 กำไรรวม' : '📉 ขาดทุนรวม'}`, value: `${totalPL >= 0 ? '+' : ''}${totalPL.toLocaleString()} บาท (${totalPL >= 0 ? '+' : ''}${totalPLPct}%)`, inline: true },
                )
                .setFooter({ text: 'ราคาอัปเดตทุก 5 นาที' })
                .setTimestamp();
            return interaction.reply({ embeds: [embed] });
        }
    }
});

if (!TOKEN || !CLIENT_ID) {
    console.error('❌ กรุณาตั้งค่า TOKEN และ CLIENT_ID ใน environment variables ก่อน!');
    process.exit(1);
}

client.login(TOKEN);
