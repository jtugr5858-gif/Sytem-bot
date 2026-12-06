const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const {
  Client,
  GatewayIntentBits,
  REST,
  Routes,
  SlashCommandBuilder,
  EmbedBuilder,
  PermissionFlagsBits
} = require('discord.js');

const CONFIG = {
  token: process.env.DISCORD_TOKEN,
  clientId: '1579226636765634662',
  ownerId: '971508119060492298',
  dbPath: path.join(__dirname, 'database.json')
};

function loadDB() {
  if (!fs.existsSync(CONFIG.dbPath)) {
    const initial = { resellers: {}, licenses: {} };
    fs.writeFileSync(CONFIG.dbPath, JSON.stringify(initial, null, 2));
    return initial;
  }
  return JSON.parse(fs.readFileSync(CONFIG.dbPath, 'utf8'));
}

function saveDB(data) {
  fs.writeFileSync(CONFIG.dbPath, JSON.stringify(data, null, 2));
}

function generateKey() {
  const part1 = crypto.randomBytes(3).toString('hex').toUpperCase();
  const part2 = crypto.randomBytes(3).toString('hex').toUpperCase();
  return `SYTEM-${part1}-${part2}`;
}

const commands = [
  new SlashCommandBuilder()
    .setName('reseller_add')
    .setDescription('Ajouter un revendeur (Owner uniquement)')
    .addUserOption(opt =>
      opt.setName('utilisateur').setDescription('Membre à promouvoir revendeur').setRequired(true)
    )
    .addNumberOption(opt =>
      opt.setName('solde').setDescription('Solde initial').setRequired(false)
    ),

  new SlashCommandBuilder()
    .setName('reseller_deposit')
    .setDescription('Ajouter du solde à un revendeur (Owner uniquement)')
    .addUserOption(opt =>
      opt.setName('utilisateur').setDescription('Revendeur').setRequired(true)
    )
    .addNumberOption(opt =>
      opt.setName('montant').setDescription('Montant à ajouter').setRequired(true)
    ),

  new SlashCommandBuilder()
    .setName('reseller_balance')
    .setDescription('Voir le solde d’un revendeur')
    .addUserOption(opt =>
      opt.setName('utilisateur').setDescription('Revendeur (optionnel)').setRequired(false)
    ),

  new SlashCommandBuilder()
    .setName('newacces')
    .setDescription('Créer une clé / abonnement')
    .addIntegerOption(opt =>
      opt.setName('jours').setDescription('Durée en jours (ex: 1, 7, 30)').setRequired(true)
    )
    .addNumberOption(opt =>
      opt.setName('cout').setDescription('Coût débité sur le solde revendeur').setRequired(true)
    )
    .addStringOption(opt =>
      opt.setName('hwid').setDescription('HWID initial (optionnel)').setRequired(false)
    ),

  new SlashCommandBuilder()
    .setName('check')
    .setDescription('Vérifier une clé d’abonnement et son HWID')
    .addStringOption(opt =>
      opt.setName('cle').setDescription('Clé SYTEM-XXXXXX-XXXXXX').setRequired(true)
    ),

  new SlashCommandBuilder()
    .setName('hwid_reset')
    .setDescription('Réinitialiser le HWID d’une clé')
    .addStringOption(opt =>
      opt.setName('cle').setDescription('Clé à réinitialiser').setRequired(true)
    )
].map(cmd => cmd.toJSON());

const client = new Client({
  intents: [GatewayIntentBits.Guilds]
});

client.once('ready', async () => {
  console.log(`Connecté en tant que ${client.user.tag}`);

  const rest = new REST({ version: '10' }).setToken(CONFIG.token);
  try {
    await rest.put(Routes.applicationCommands(CONFIG.clientId), { body: commands });
    console.log('Commandes slash enregistrées avec succès.');
  } catch (err) {
    console.error('Erreur enregistrement commandes :', err);
  }
});

client.on('interactionCreate', async interaction => {
  if (!interaction.isChatInputCommand()) return;

  const db = loadDB();
  const userId = interaction.user.id;
  const isOwner = userId === CONFIG.ownerId;
  const isReseller = Boolean(db.resellers[userId]) || isOwner;

  if (interaction.commandName === 'reseller_add') {
    if (!isOwner) {
      return interaction.reply({ content: 'Commande réservée au propriétaire du bot.', ephemeral: true });
    }
    const target = interaction.options.getUser('utilisateur');
    const solde = interaction.options.getNumber('solde') ?? 0;

    db.resellers[target.id] = {
      balance: solde,
      createdAt: Date.now()
    };
    saveDB(db);

    return interaction.reply({
      content: `Revendeur ajouté : <@${target.id}> | Solde initial : **${solde}**`
    });
  }

  if (interaction.commandName === 'reseller_deposit') {
    if (!isOwner) {
      return interaction.reply({ content: 'Commande réservée au propriétaire du bot.', ephemeral: true });
    }
    const target = interaction.options.getUser('utilisateur');
    const montant = interaction.options.getNumber('montant');

    if (!db.resellers[target.id]) {
      db.resellers[target.id] = { balance: 0, createdAt: Date.now() };
    }
    db.resellers[target.id].balance += montant;
    saveDB(db);

    return interaction.reply({
      content: `Solde mis à jour pour <@${target.id}> : **${db.resellers[target.id].balance}**`
    });
  }

  if (interaction.commandName === 'reseller_balance') {
    const target = interaction.options.getUser('utilisateur') || interaction.user;
    const info = db.resellers[target.id];
    const balance = info ? info.balance : 0;

    return interaction.reply({
      content: `Solde de <@${target.id}> : **${balance}**`,
      ephemeral: true
    });
  }

  if (interaction.commandName === 'newacces') {
    if (!isReseller) {
      return interaction.reply({ content: 'Tu n’as pas accès revendeur.', ephemeral: true });
    }

    const days = interaction.options.getInteger('jours');
    const cost = interaction.options.getNumber('cout');
    const hwid = interaction.options.getString('hwid') || null;

    if (days <= 0 || cost < 0) {
      return interaction.reply({ content: 'Durée ou coût invalide.', ephemeral: true });
    }

    if (!isOwner) {
      if (db.resellers[userId].balance < cost) {
        return interaction.reply({
          content: `Solde insuffisant (${db.resellers[userId].balance} disponible, ${cost} requis).`,
          ephemeral: true
        });
      }
      db.resellers[userId].balance -= cost;
    }

    const key = generateKey();
    const expiresAt = Date.now() + days * 24 * 60 * 60 * 1000;

    db.licenses[key] = {
      key,
      hwid,
      expiresAt,
      createdBy: userId,
      createdAt: Date.now()
    };
    saveDB(db);

    const embed = new EmbedBuilder()
      .setTitle('Nouvel accès créé')
      .setColor(0x2ecc71)
      .addFields(
        { name: 'Clé', value: `\`${key}\``, inline: false },
        { name: 'Durée', value: `${days} jour(s)`, inline: true },
        { name: 'HWID', value: hwid ? `\`${hwid}\`` : 'Non lié', inline: true },
        {
          name: 'Solde restant',
          value: isOwner ? 'Illimité (Owner)' : `${db.resellers[userId].balance}`,
          inline: true
        }
      );

    return interaction.reply({ embeds: [embed], ephemeral: true });
  }

  if (interaction.commandName === 'check') {
    const key = interaction.options.getString('cle').trim().toUpperCase();
    const lic = db.licenses[key];

    if (!lic) {
      return interaction.reply({ content: 'Clé introuvable.', ephemeral: true });
    }

    const now = Date.now();
    const active = lic.expiresAt > now;
    const remainingDays = Math.max(0, Math.ceil((lic.expiresAt - now) / (24 * 60 * 60 * 1000)));

    const embed = new EmbedBuilder()
      .setTitle('Statut de la clé')
      .setColor(active ? 0x3498db : 0xe74c3c)
      .addFields(
        { name: 'Clé', value: `\`${lic.key}\``, inline: false },
        { name: 'État', value: active ? `Actif (${remainingDays}j restants)` : 'Expiré', inline: true },
        { name: 'HWID', value: lic.hwid ? `\`${lic.hwid}\`` : 'Aucun', inline: true }
      );

    return interaction.reply({ embeds: [embed], ephemeral: true });
  }

  if (interaction.commandName === 'hwid_reset') {
    if (!isReseller) {
      return interaction.reply({ content: 'Tu n’as pas accès revendeur.', ephemeral: true });
    }

    const key = interaction.options.getString('cle').trim().toUpperCase();
    const lic = db.licenses[key];

    if (!lic) {
      return interaction.reply({ content: 'Clé introuvable.', ephemeral: true });
    }

    lic.hwid = null;
    saveDB(db);

    return interaction.reply({
      content: `HWID réinitialisé pour la clé \`${key}\`.`,
      ephemeral: true
    });
  }
});

if (!CONFIG.token) {
  console.error('DISCORD_TOKEN manquant dans les variables d’environnement.');
  process.exit(1);
}

client.login(CONFIG.token);
