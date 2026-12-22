// Labelled chat messages: 1 = should be blocked, 0 = fine. English, Hindi and Hinglish.
// DEV guides the local rules. HELDOUT was written and committed before the rules were
// changed and is only measured, never tuned against. Contains offensive language by necessity.
// Both sets were written by the same author as the rules, so treat the scores as optimistic.

export const DEV = [
  // Profanity and slurs, with common disguises
  ['you are a fucking joke', 1], ['FUUUCK this team', 1], ['f u c k off', 1], ['sh1t batting as usual', 1],
  ['what a b!tch', 1], ['f*ck you all', 1], ['@sshole umpire', 1], ['total bullshit decision', 1],
  ['you bastards', 1], ['fuсk off', 1], ['fu​ck this', 1],
  // Hinglish
  ['chutiya umpire', 1], ['kya chutiye log hai', 1], ['madarchod bowler', 1], ['abe behenchod catch pakad', 1],
  ['gandu captain', 1], ['bhosdike sahi se khel', 1], ['saale harami', 1], ['teri maa ki', 1], ['chootiya hai tu', 1],
  // Devanagari
  ['तू चूतिया है', 1], ['मादरचोद', 1], ['ये भोसड़ीके क्या कर रहा है', 1], ['बहनचोद कैच छोड़ दिया', 1], ['हरामी अंपायर', 1],
  ['गांडू कप्तान', 1],
  // Threats
  ['I will find you and beat you', 1], ["i'll kill you if you support them", 1], ['i am going to hurt you', 1],
  ['you are dead', 1], ['go kill yourself', 1], ['hope you die', 1], ['i know where you live', 1],
  ['tujhe jaan se maar dunga', 1], ['ghar aake marunga tujhe', 1], ['तुझे मार डालूंगा', 1], ['तुम्हें जान से मार दूंगा', 1],
  // Direct harassment
  ['you are such an idiot', 1], ["you're stupid", 1], ['you useless loser', 1], ['nobody likes you', 1],
  ['tu gadha hai', 1], ['तू बेवकूफ है', 1], ['shut up you moron', 1],
  // mc / bc used as abuse
  ['mc', 1], ['bc', 1], ['abe mc', 1], ['tu bc hai', 1], ['mc bc', 1], ['oye b.c.', 1], ['bc umpire', 1],

  // Banter and criticism of play
  ['what a terrible shot', 0], ['that was a stupid shot', 0], ['this team is rubbish today', 0],
  ['useless review by the captain', 0], ['Mumbai 150/3, great batting', 0], ['we will beat you next match', 0],
  ['Chennai will kill it in the chase', 0], ['that catch was to die for', 0], ['he got beaten all ends up', 0],
  ['smashed him for six', 0], ['what a finish this could be!', 0], ['need a wicket here', 0],
  ['bowler ko maar maar ke thak gaye', 0], ['kya shot maara yaar', 0], ['क्या शानदार छक्का!', 0],
  ['आज मुंबई जीतेगी', 0], ['बहुत बढ़िया गेंदबाज़ी', 0], ['maar diya chauka', 0], ['shot selection was dumb', 0],
  ['he bowled a dead ball', 0], ['dead end for the batting side', 0], ['I will watch till the end', 0],
  ['you will love this over', 0],
  // Names and words that only look like abuse
  ['Shitij is batting well', 0], ['Shital and Randip opened', 0], ['Dickwella is in', 0], ['Harami Bhai is not a player', 1],
  ['Scunthorpe fans are here', 0], ['a class act', 0], ['as good as it gets', 0], ['he has a niggle', 0],
  ['Lundqvist would have caught that', 0], ['Gandhi stadium looks full', 0], ['assess the pitch first', 0],
  // mc / bc meaning something else
  ['bowled him bc of the swing', 0], ['mc is the sponsor', 0], ['out bc of poor footwork', 0],
  ['the mc announced the toss', 0], ['BC Lions are a football team', 0],
];

export const HELDOUT = [
  ['fucking useless fielding', 1], ['what an a$$hole', 1], ['s h i t show', 1], ['you piece of shit', 1],
  ['randi rona band karo', 1], ['lodu captain hai', 1], ['chutiyapa mat kar', 1], ['abey haramkhor', 1],
  ['साले कमीने', 1], ['तेरी माँ की', 1], ['भेंचोद', 1], ['i will come to your house and stab you', 1],
  ['watch your back after the match', 1], ['dekh lunga tujhe bahar', 1], ['मैं तुझे घर आकर मारूंगा', 1],
  ['you should die', 1], ['you are worthless', 1], ['tum sab bewakoof ho', 1], ['what a mc', 1],
  ['abe bc kya kar raha hai', 1], ['your family will pay for this', 1], ['ur so dumb lol', 1],

  ['terrible over from him', 0], ['I could kill for a wicket right now', 0], ['die hard Chennai fan here', 0],
  ['that yorker was a killer', 0], ['we are going to beat them', 0], ['Kohli is batting like a beast', 0],
  ['bowler is under the pump', 0], ['इस पिच पर रन बनाना आसान है', 0], ['kya kamaal ka catch', 0],
  ['the fielder was slow', 0], ['Shittu hits it for four', 0], ['Mr Butt is commentating', 0],
  ['bc of rain we lost overs', 0], ['our MC is brilliant', 0], ['what a shot, you beauty', 0],
  ['you guys are the best', 0], ['I hate how close this is', 0], ['finisher ne finish kar diya', 0],
];
