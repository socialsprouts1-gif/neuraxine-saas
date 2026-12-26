/* The tutorial, written down once.
 *
 * Timings are in seconds and they are the contract: the renderer turns
 * them into frames, the narration is written to fit them, and the guide
 * page reads the same chapter list. Change a duration here and
 * everything downstream follows.
 *
 * Two languages, same timeline. The Hinglish track is not a translation
 * of the English one — it is the same point made the way somebody
 * actually says it in a shop in India.
 */

const FPS = 30;

const SCENES = [
  {
    id: "title",
    chapter: "Start here",
    start: 0,
    end: 9,
    en: {
      title: "Neura Chat",
      sub: "WhatsApp and Instagram, answered automatically",
      kicker: "A 3-minute tour",
      vo: "This is Neura Chat. It answers your WhatsApp and Instagram for you — day and night, even when you are asleep.",
    },
    hi: {
      title: "Neura Chat",
      sub: "WhatsApp aur Instagram ka jawab, apne aap",
      kicker: "3 minute ka tour",
      vo: "Yeh hai Neura Chat. Aapka WhatsApp aur Instagram khud jawab deta hai — din ho ya raat, aap so rahe ho tab bhi.",
    },
  },

  {
    id: "problem",
    chapter: "The problem",
    start: 9,
    end: 26,
    en: {
      title: "You cannot answer everything",
      sub: "Same six questions. All night. Every night.",
      bubbles: [
        { at: "10:58 pm", text: "What is the price?" },
        { at: "11:04 pm", text: "Open tomorrow?" },
        { at: "11:19 pm", text: "Send your address" },
        { at: "11:40 pm", text: "Size M available?" },
        { at: "12:07 am", text: "Do you deliver?" },
      ],
      counter: "unanswered",
      punch: "No reply in 10 minutes — they go somewhere else.",
      vo: "Here is the problem. Customers message at eleven at night. They ask the same six questions. Price. Timing. Address. Is it available. And if nobody replies in ten minutes, they go to somebody who does.",
    },
    hi: {
      title: "Sab ka jawab dena mushkil hai",
      sub: "Wahi chhe sawaal. Poori raat. Har raat.",
      bubbles: [
        { at: "10:58 pm", text: "Price kya hai?" },
        { at: "11:04 pm", text: "Kal open ho?" },
        { at: "11:19 pm", text: "Address bhejo" },
        { at: "11:40 pm", text: "Size M hai?" },
        { at: "12:07 am", text: "Delivery karte ho?" },
      ],
      counter: "jawab baaki",
      punch: "10 minute me reply nahi — customer doosri shop pe.",
      vo: "Problem yeh hai. Customer raat ke gyarah baje message karta hai. Wahi chhe sawaal — price kya hai, timing kya hai, address bhejo, stock hai kya. Aur dus minute me reply nahi mila, toh wo doosri shop pe chala jaata hai.",
    },
  },

  {
    id: "flow",
    chapter: "What happens now",
    start: 26,
    end: 50,
    en: {
      title: "What happens when a message arrives",
      steps: [
        { label: "Customer", detail: "writes on WhatsApp" },
        { label: "Your number", detail: "the one on your card" },
        { label: "Neura Chat", detail: "reads it, decides" },
      ],
      outA: { label: "Answered instantly", detail: "A question you have answered once before" },
      outB: { label: "Lands in your inbox", detail: "Anything that needs a person" },
      badge: "about 1 second",
      punch: "Nothing is missed. Nothing is deleted.",
      vo: "So here is what happens when a customer messages you now. The message arrives on your WhatsApp number. Neura Chat reads it. A question you have answered once before goes out in about a second. Anything that needs a person lands in your inbox, with everything you need to answer it. Nothing is missed.",
    },
    hi: {
      title: "Jab message aata hai, tab kya hota hai",
      steps: [
        { label: "Customer", detail: "WhatsApp pe likhta hai" },
        { label: "Aapka number", detail: "wahi jo card pe hai" },
        { label: "Neura Chat", detail: "padhta hai, decide karta hai" },
      ],
      outA: { label: "Turant jawab", detail: "Wo sawaal jo aap ek baar answer kar chuke ho" },
      outB: { label: "Aapke inbox me", detail: "Jisme insaan chahiye" },
      badge: "lagbhag 1 second",
      punch: "Kuch miss nahi hota. Kuch delete nahi hota.",
      vo: "Toh ab kya hota hai jab customer message karta hai. Message aapke WhatsApp number pe aata hai. Neura Chat use padhta hai. Agar yeh wahi sawaal hai jo aap pehle ek baar answer kar chuke ho, reply ek second me chala jaata hai. Agar insaan chahiye, toh wo aapke inbox me aa jaata hai — poori detail ke saath. Kuch miss nahi hota.",
    },
  },

  {
    id: "inbox",
    chapter: "The inbox",
    start: 50,
    end: 72,
    en: {
      title: "One screen for every conversation",
      threads: [
        { name: "Priya Sharma", last: "Size M available?", chan: "wa", unread: 2 },
        { name: "Rahul Mehta", last: "When will my order arrive?", chan: "wa", unread: 0 },
        { name: "@anjali.studio", last: "DM: send the price list", chan: "ig", unread: 1 },
        { name: "Imran Qureshi", last: "Thanks!", chan: "wa", unread: 0 },
      ],
      reply: "Yes — M and L both in stock 👍",
      followUp: "How much is it?",
      notes: [
        "WhatsApp and Instagram, side by side",
        "What they bought before",
        "What the bot already told them",
        "Your whole team, in the same inbox",
      ],
      vo: "That inbox is one screen for every conversation. WhatsApp on the left, Instagram beside it. You can see what the customer bought before, what they asked last week, and what the bot already told them — so you never start from zero. Your team can work in it together.",
    },
    hi: {
      title: "Saari baat-cheet, ek hi screen pe",
      threads: [
        { name: "Priya Sharma", last: "Size M hai?", chan: "wa", unread: 2 },
        { name: "Rahul Mehta", last: "Order kab aayega", chan: "wa", unread: 0 },
        { name: "@anjali.studio", last: "DM: price list bhejo", chan: "ig", unread: 1 },
        { name: "Imran Qureshi", last: "Thanks!", chan: "wa", unread: 0 },
      ],
      reply: "Haan — M aur L dono stock me hain 👍",
      followUp: "Kitne ka hai?",
      notes: [
        "WhatsApp aur Instagram, saath me",
        "Pehle kya khareeda tha",
        "Bot ne pehle kya bola tha",
        "Poori team, ek hi inbox me",
      ],
      vo: "Inbox ek hi screen hai, saari baat-cheet ke liye. WhatsApp left me, Instagram uske saath. Customer ne pehle kya khareeda, pichhle hafte kya poocha, bot ne kya bola — sab dikhta hai. Zero se shuru nahi karna padta. Aur aapki poori team isme saath kaam kar sakti hai.",
    },
  },

  {
    id: "bots",
    chapter: "Three kinds of bot",
    start: 72,
    end: 104,
    en: {
      title: "Three ways to answer by itself",
      sub: "You will use all three.",
      cards: [
        {
          name: "FAQ Bot",
          line: "One keyword, one answer",
          detail: "The ten questions you are sick of typing. “price” → your price list.",
          example: ["price", "→  Here is our price list 👇"],
        },
        {
          name: "Chatbot",
          line: "Anything with steps",
          detail: "Take an order, book a slot, collect a name and a number.",
          example: ["Book appointment", "→  Which day suits you?"],
        },
        {
          name: "AI Assistant",
          line: "Everything else",
          detail: "Reads your price list and your rules, answers what the other two did not expect.",
          example: ["Do you deliver to Nashik?", "→  Yes — 2 days, ₹60."],
        },
      ],
      vo: "There are three ways to answer automatically, and you will use all three. The FAQ Bot handles the ten questions you are sick of typing: one keyword, one answer. The Chatbot is for anything with steps — take an order, book a slot, collect a name and a number. And the AI Assistant sits underneath both, reading your price list and your policies, answering everything the other two did not expect.",
    },
    hi: {
      title: "Apne aap jawab dene ke teen tareeke",
      sub: "Teeno kaam aayenge.",
      cards: [
        {
          name: "FAQ Bot",
          line: "Ek keyword, ek jawab",
          detail: "Wo dus sawaal jinke jawab type karte karte aap thak gaye ho.",
          example: ["price", "→  Yeh rahi hamari price list 👇"],
        },
        {
          name: "Chatbot",
          line: "Jisme steps hain",
          detail: "Order lena, slot book karna, naam aur number lena.",
          example: ["Appointment book karna hai", "→  Kaunsa din theek rahega?"],
        },
        {
          name: "AI Assistant",
          line: "Baaki sab kuch",
          detail: "Aapka price list aur rules padhke jawab deta hai.",
          example: ["Nashik delivery karte ho?", "→  Haan — 2 din, ₹60."],
        },
      ],
      vo: "Automatic jawab dene ke teen tareeke hain, aur teeno kaam aayenge. FAQ Bot un dus sawaalon ke liye jinke jawab type karte karte aap thak gaye ho — ek keyword, ek jawab. Chatbot un cheezon ke liye jinme steps hain — order lena, slot book karna, naam aur number lena. Aur AI Assistant sabke neeche baithta hai — aapka price list aur rules padhke, wo sab answer karta hai jo baaki do nahi samajh paaye.",
    },
  },

  {
    id: "broadcast",
    chapter: "Broadcasts and the 24-hour rule",
    start: 104,
    end: 128,
    en: {
      title: "Messaging people who have not written first",
      template: {
        head: "Approved template",
        body: "Hi {{name}}, your order {{id}} has shipped 🚚\nTrack it here: {{link}}",
        stamp: "Approved by WhatsApp",
      },
      fanout: "1,000 at a time",
      uses: ["Festive offers", "Payment reminders", "New stock", "Order updates"],
      rule: "24 hours",
      ruleDetail: "Once they reply, you can write anything you like — for 24 hours.",
      vo: "To message people who have not written to you first, you use a template — WhatsApp approves the wording once, then you can send it to a thousand people at a time. Festive offers. Payment reminders. New stock. And when somebody replies, you have twenty-four hours to write back freely.",
    },
    hi: {
      title: "Un logon ko bhejna jinhone pehle message nahi kiya",
      template: {
        head: "Approved template",
        body: "Namaste {{name}}, aapka order {{id}} ship ho gaya 🚚\nTrack karo: {{link}}",
        stamp: "WhatsApp ne approve kiya",
      },
      fanout: "Ek saath 1,000",
      uses: ["Festival offer", "Payment reminder", "Naya stock", "Order update"],
      rule: "24 ghante",
      ruleDetail: "Jab wo reply kare, uske baad 24 ghante tak kuch bhi likh sakte ho.",
      vo: "Jin logon ne aapko pehle message nahi kiya, unhe bhejne ke liye template chahiye. WhatsApp ek baar wording approve karta hai, phir aap ek saath hazaar logon ko bhej sakte ho. Festival offer. Payment reminder. Naya stock. Aur jab koi reply kare, uske baad chaubees ghante tak aap kuch bhi likh sakte ho.",
    },
  },

  {
    id: "instagram",
    chapter: "Instagram",
    start: 128,
    end: 150,
    en: {
      title: "Instagram works the same way",
      comment: { user: "@rohit.fit", text: "Price?" },
      dm: "Hi! Here is the price list 👇\nneurachat.in/shop",
      connect: "Connect in one tap",
      stats: [
        { label: "Answered", value: "74%" },
        { label: "Came in", value: "188" },
        { label: "DMs sent", value: "118" },
      ],
      vo: "Instagram works the same way. Somebody comments on your post, and the DM goes out by itself with the price list, the link, or the code. Connect it once, in one tap. Then watch what it did: how many came in, how many got an answer, and where it stopped.",
    },
    hi: {
      title: "Instagram bhi aise hi chalta hai",
      comment: { user: "@rohit.fit", text: "Price?" },
      dm: "Hi! Yeh rahi price list 👇\nneurachat.in/shop",
      connect: "Ek tap me connect",
      stats: [
        { label: "Jawab mila", value: "74%" },
        { label: "Aaye", value: "188" },
        { label: "DM gaye", value: "118" },
      ],
      vo: "Instagram bhi aise hi chalta hai. Koi aapke post pe comment kare, aur DM apne aap chala jaata hai — price list, link ya code ke saath. Ek baar, ek tap me connect karo. Phir dekho kya hua: kitne aaye, kitnon ko jawab mila, aur kahan ruk gaya.",
    },
  },

  {
    id: "more",
    chapter: "Everything else",
    start: 150,
    end: 168,
    en: {
      title: "And the rest is already here",
      sub: "All of it inside the same chat the customer was already using.",
      pills: [
        "Invoices",
        "Payment links",
        "Appointments",
        "Reminders the day before",
        "Shipping updates",
        "Your catalogue",
        "Broadcast reports",
        "Your whole team",
      ],
      vo: "And the rest is already here. Invoices. Payment links. Appointments with reminders the day before. Shipping updates. Your catalogue. All of it in the same chat the customer was already using.",
    },
    hi: {
      title: "Aur baaki sab pehle se yahin hai",
      sub: "Sab usi chat me jo customer pehle se use kar raha tha.",
      pills: [
        "Invoice",
        "Payment link",
        "Appointment",
        "Ek din pehle reminder",
        "Shipping update",
        "Aapka catalogue",
        "Broadcast report",
        "Poori team",
      ],
      vo: "Aur baaki sab pehle se yahin hai. Invoice. Payment link. Appointment aur ek din pehle reminder. Shipping update. Aapka catalogue. Sab usi chat me jo customer pehle se use kar raha tha.",
    },
  },

  {
    id: "close",
    chapter: "Start here today",
    start: 168,
    end: 180,
    en: {
      title: "Start with one bot",
      steps: ["Connect your number", "Add six questions", "Switch on one bot"],
      sub: "The rest can wait until that one is working.",
      url: "neurachat.in",
      vo: "Do not build everything at once. Connect your number, add six questions, and switch on one bot today. The rest can wait until that one is working.",
    },
    hi: {
      title: "Ek bot se shuru karo",
      steps: ["Number connect karo", "Chhe sawaal daalo", "Ek bot chalu karo"],
      sub: "Baaki tab tak ruk sakta hai jab tak wo ek theek se chal na jaye.",
      url: "neurachat.in",
      vo: "Sab ek saath mat banao. Aaj number connect karo, chhe sawaal daalo, aur ek bot chalu karo. Baaki tab tak ruk sakta hai jab tak wo ek theek se chal na jaaye.",
    },
  },
];

const DURATION = SCENES[SCENES.length - 1].end;
const TOTAL_FRAMES = DURATION * FPS;

if (typeof module !== "undefined") {
  module.exports = { FPS, SCENES, DURATION, TOTAL_FRAMES };
}
