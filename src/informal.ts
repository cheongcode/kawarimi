/** Names typed the way people type in chat: lower case, no punctuation, often without a surname. */
import type { Span } from './detect.js';
import { each } from './match.js';
import { isOrdinary, plainWord } from './ordinary.js';

const set = (s: string) => new Set(s.split(/\s+/));
/** Given names that are not also everyday words, so one alone is enough. */
const GIVEN = set(`bea abby addison aiden alana alec alicja alina alisha alvina amos anastasia andre andreas anton antony ariana arianna astrid ava avery bella benny bernie betty  bobby bonnie brad bradley brent bryce byron camilla carina carrie cathy chad chantel chris christy chrissy clarisse clayton clive cody conrad corey courtney  damon danny darius darrell darrel daryl davina deanna declan deirdre delilah denzel derrik devin dexter diane   doreen dwayne eden elias elise eliza ella elliot elliott elsa elvin elvis emil emilia emmanuel erika erin esmond estelle ester ethel evan evangeline evonne ezra fabian faye felicity fernando finn   freddie freddy frederic fredrick gavin gemma germaine gina giselle gladys godfrey greg greta gwyneth hailey hans harvey heidi helena herman hilary horace humphrey  imelda ingrid irvin isaiah  jacky jacob jake jamison  janelle jaslyn jasper javier jeanette jeannie jeff jeffery jen jenn jermaine jerald jeslyn  jill joanne jodie joey joleen jolin jolyn jon jonny josh josiah josie  jules   justina kaitlyn karina karl kate kathryn katrina kayla keira kelsey kendra kendrick kieran  kristin lana lauretta leon leona leonardo leroy lester levi liam lilian lillian linus lizzie lois lorraine louie lucy luther lyn mabelle maddie maggie maisie malvin mandy marco marcel margery margie mariel  marjorie marlene marlon martina marty matt mathilda maude mavis maya mia micah micheal mick mindy minnie mitchell moira molly  murray myra myron nadya nate  neil  nellie nicky nicola nicolas nikki noah noelle olga ophelia orson oswald otto patty pearlyn    phil philippa  prudence queenie quentin quincy rachael ralph randy raquel reggie renee rene rhys rita robbie robyn rochelle roderic romeo ron ronnie rosalyn rosanna roslyn rowan ruben rufus rupert ruth sadie salina sammy sasha   shanna shawna shelley shelly sherlyn sherman sherwin sienna silas simone sonya stan stefan stefanie steph stewart tasha teddy tessa thea theo tiff tilly tobias todd trisha troy ulysses ursula valencia valentina velma vernice vicky vince viola  vivienne wallace  warwick wayne wilbur wilma yasmin yasmine yolanda zack zander zane zara zelda aaron abigail adeline adrian agnes aidan aileen alan albert alex alexander alexis alfred alice alicia alison allan allie alvin amanda amelia
  amy andrea andrew andy angela angeline anita anna annabel annabelle anne annie anthony antonio ariel arthur ashley audrey barbara beatrice belinda benedict benjamin bernard bernice bert
  bianca blake brandon brenda brendan brian bridget bruce bryan caleb calvin cameron candice carina carl carla carlos carmen carol caroline cassandra catherine cecilia cedric
  celeste celine charles charlene charmaine cheryl chloe christina christine christopher cindy claire clara clarence clarissa claudia clement colin colleen connie corinne craig cynthia
  damien daniel danielle daphne darren darryl dave david deborah debbie delia denise dennis derek derrick desmond diana dominic donald dorothy doris douglas duncan dylan edgar edmund eddie
  edward edwin eileen elaine elena eleanor elijah elizabeth ellen elsie emily emma eric erica ernest esther ethan eugene eunice eva evelyn felicia felix fiona francesca francis
  frederick gabriel gabrielle gareth gary genevieve geoffrey george gerald geraldine gerard gilbert gillian glenn gloria gordon graham gregory gwen gwendolyn hannah harold harriet
  hazel heather hector helen henry herbert howard hubert hugo ian ignatius imran irene isaac isabel isabella isabelle ivan jacinta jackie jackson jacob jacqueline jaden jake james jamie jane janet janice
  jared jason jayden jeffrey jenna jennifer jenny jeremiah jeremy jerome jerry jessica jessie jillian jimmy joan joanna joanne jocelyn joel johnny johnathan jolene jonathan jonas joseph josephine joshua joyce
  juan judith judy julia julian juliana julie justin karen karl kate katherine kathleen kathy katie keith kelly  ken kenneth kenny kevin kimberly kirsten kristen kristy kyle
  larry laura lauren lawrence leah leonard leslie lionel lisa louis louise lucas lucia luis luke lydia lynette lynn mabel madeline magdalene malcolm marcia marcus margaret maria marianne marie marilyn
  mario marissa martha martin marvin mathew matilda matthew maureen maurice maxine megan melanie melissa melvin mervyn michael michelle mikhail miguel miranda mohan monica
  nadine nancy naomi natalie natasha nathan nathaniel nelson nicholas nicole nigel noel nora norman olivia oliver oscar owen pamela patricia patrick paul paula pauline pedro peggy
  peter philip phoebe phyllis rachel ramon randall raphael raymond rebecca regina reginald reuben rhonda ricardo richard ricky robert roberta robin roderick rodney roger roland ronald rosa rosalind rosie rosemary
  roxanne roy rudy russell ryan sabrina sally samantha samuel sandra sara sarah sebastian selina benji bryant serena shannon sheryl sherilyn shermin sharon shaun shawn sheila shermaine sherry shirley sidney simon sonia sophia sophie stacey stanley stella
  stephanie stephen steve steven stuart susan suzanne sylvia tabitha tammy tania tara ted terence teresa terrence theodore theresa thomas tiffany timothy tina toby tommy tony tracy
  trevor tristan valerie vanessa vera vernon veronica victor vincent vivian vivien walter warren wayne wendy wesley wilfred william winnie winston xavier yvonne yvette zachary zoe`);
/** Names that are also words or places: only a name when another name stands beside them. */
const MAYBE = set(`md ben wan ain aye noe mori terry marina jan billy daisy juliet junior perry pete wanda percy violet scott shane ned nell ida dora flora freda jess jude morgan sterling kirk pierre kelvin dion isla amber angel april art august austin bill bob brook carter charity charlie charlotte chase chelsea christian clay cliff crystal dale dan dawn dean don drew earl
  faith frank gene georgia ginger glen grace grant guy harry hope hunter iris ivy jack jade jasmine jay jean jewel jim jo joe john jordan joy june kay lance lily logan luna mark mary mason max may melody mercy mike miles nick
  olive pat paris pearl penny ray rex rich rob robin rose ruby sam sandy sean sky sue summer sunny taylor terry tim tom tyler victoria virginia will`);
const MALAY_INDIAN = set(`atiqah arifin yahya nadia rahim rahman hossain hussain uddin islam miah akter begum khatun chowdhury sohel rana rakib aishah farhana hazim hana hanafi hafizuddin amira aqilah batrisyia dayang fairuz ghazali hasnah ilyas izzah jannah kamarul liyana mariah nabil qistina rashid sabri shahrizal syakir taufik yazid zaki zulhilmi anbu arumugam balan chitra dhanush elavarasan geetha hari ilango janani kavya leela manikandan nandini oviya parthiban rekha sangeeta tharani vel vetri yuvaraj raj faris zul azman nabilah rasid rakesh mahesh naresh lokesh yogesh jagdish satish girish rajeev ashwin nikhil rohit tarun varun vivek siva sivaraman shreya sunita sunil anil vinay ajay amit ankit viknesh vigneswaran vikneswaran thiru thinesh dharshini darshini yogeswari yoges kishen kishan navin naveen nithin nitin pavithra pavitra sathiya shamini sharmila sivanesan sugumar tamil thivya vaani yamini lina azizul azreen azrina badrul baharudin fitri fikri hakimah hidayat huda irdina izzati khalisah mardiana mawar najib nazim nordin norhaliza ridhwan rahmat rashidi roslinda rozita salim sarimah shafie sofea sofia syazwan umar umairah wahid wati yasir yusri zahid zahra zahrah zulaikha abdul abdullah adnan afiq ahmad ahmed aisha aisyah aiman akmal ali alif amin aminah amir amirah amirul anand ananya anjali arif arjun arun ashok asri asyraf ayesha azhar aziz azizah azlan azman azmi
  balakrishnan chandra chandran danial deepa deepak devi dinesh divya durga elango fadhil fadli faisal faiz faizal farah farhan farid faridah fatimah fauzi fazli firdaus ganesh gopal govind gurpreet hafiz hafizah haikal hakim halim halimah hamid hamzah
  harish harjit harpreet haris hasan hashim hassan haziq hidayah hussein ibrahim idris iman indra irfan iskandar ismail izzat jagdeep jamal jamilah jasmin johari kalai kamal kannan karthik kartik kasim kavitha khadijah khairul khalid khalifah kiran krishna krishnan kumar kumaran
  lakshmi latifah lokman mahendran malini manoj maryam mariam meena megat mohamad mohamed mohammad mohammed mohd muhammad mukesh murugan mustafa muthu nadiah nair naidu narayanan natarajan nazri neha nirmala nisha nithya noor noraini norliza nur nurul nurhaliza osman
  palani pillai prakash pradeep pranav prasad praveen prem preeti priya priyanka puteri raihan raja rajan rajesh rajendran rajeswari rajiv raju ramasamy ramesh ramli rani ranjit rashid rashidah ravi reddy rekha ridzuan rizal rohan rohani rohit rosli rosmah rosnah roslan sanjay santhosh sanjeev saravanan
  syafiqah syafiqa syahira shahirah nurin nabila nabilah natasya insyirah husna hanis hakimi irwan izwan jufri juliana kamariah kartini mahmud mahmood marlina masturah maznah mimi munirah nazirah nizam norhayati norashikin ramlah razak rosmawati ruslan safiah salmah saiful shahidah suhaimi suraya suzana zaini zaleha zarina zubaidah zulfadli
  aravind aswin bhavani dhanya gayathri gowri jaya jayanthi kalyani karuna lavanya madhavan mageswari mangala meenakshi muthusamy nagarajan padma parvathi pooja pushpa raghavan rajkumar revathi sangeetha selvaraj shalini shivani sivaraj sneha sowmya sudha suganya sundar swetha thilaga vanitha vasudevan vijaya yogesh
  saroja sathish selvam selvi senthil shafiq shahrul shanti sharifah sharma shankar siti sivakumar srinivasan subramaniam sulaiman suresh suriani sushila syafiq syahirah syed thanabalan uma usha vasanthi venkat vignesh vijay vikram vimala vinod vishnu yusof yusoff yusuf zainab zainal zakaria zaki zul zulkifli`);
/** Syllables of Chinese given names as spelled in Singapore, leaving out everyday English and Malay words. */
const SYLLABLE = set(`tat fai kia soo hin tze tsz seok gim cheok fei lung keung kwai yeen yean chern jiun huey shu sher jing ying ying ling kean suet hoon wun yoong sook siok chiat leck hwei jeng kwong choy
  shian ee ching chye hui xiu sui mun ngee pheng keat leok seow soong teng woei yi yong
  ah ao bao bei bian biao bie bing boey boh cai cang cao ce cen ceng chang chao chee chen cheng chiang chiew ching chong choo choon chou chu chuai chuan chuang chui chun chuo chwee
  cong cou cu cuan cui cun cuo dao dei dian diao diu duan dun duo eng fei feng fong foong fou gei gek geng geok ghee ghim gou gua guai guan guang guat gui guo hean hei heng hian
  hiang hiap hock hoon hou hsiang hsiao hsin hua huai huan huang huat hui hun huo hwa hwee jia jian jiang jiao jiat jie jin jing jiong jiu juan jue jun jyh kah kang kao kaun keat
  keng keong khai khee kheng khim khoon kiang kiat kok koon kua kuai kuan kuang kui kun kuo kwan kwang kwee leck leng lia lian liang liao lim ling liow liu lue lun luo meng mian miao
  mie min ming miu moi mou moy muay mui nang nao nei nen neng neo ngoh nian niang niao nie nin ning niu nong nuan nuo oon pei peng phaik pheng phuay pian piao poh pou qia qian qiang
  qiao qie qin qing qiong qiu quan que qun qwee reng rong rou ru ruan rui ruo seng seok shai shan shang shao shen sheng shi shou shu shua shuai shuan shuang shui shun shuo siang siew
  siok siong soh sou suan suo sze szu teck teng thiam thian thye tian tiao ting tiong tou tuan tun tuo tzu wah wei wen weng woei woon xia xian xiang xiao xie xin xing xiong xiu xu
  xuan xue xun yao yeng yeok yeow yew ying yoke yong yoong yue yuen yun zai zan zang zao ze zei zen zeng zha zhai zhan zhang zhao zhe zhen zheng zhi zhong zhou zhu zhua zhuan zhuang
  zhui zhun zhuo zong zou zu zuan zui zun zuo jiahui jiawei jiahao junjie junwei junhao kaixin lijun meiling minghui peishan shihui shiting weijie weiling weiming wenjie xiaoming
  xinyi xinying xueling yihan yijun yingying yiling yuting yuxuan zhihao zhiwei zihan zihao zixuan huimin huiling huiting jiaying jiamin jingyi`);
/** Name syllables that are also words. They count only next to a clear one. */
const SYLLABLE_WORD = set('wee tuck sock oon how foo lim tan kang ann may ai an ang ba bai ban bang bee ben beng bi bin bo boon bu ca can cha chai chan che cher chew chi chin chor ci da dai dan dang de deng di die ding dong dou du dui ei en er fa fan fang fatt fen fo fu ga gai gan gang gao ge gen gong gu gun ha hai han hang hao he hen hoe hong hor hu ji joo ju ka kai kan ke kee ken kim kin kit kong kou ku kum la lai lan lang lao lay le lei li lie lin long loon lou lu luan ma mai man mang mao me mee mei men mi mo mu na nai nan ne nee ni nu ou pa pai pan pang pao peck pen pi pie pin ping po pok pu qi qu ran rang rao re ren ri run sa sai san sang sao se sen sha she si song soon sow su sui sun swee ta tai tan tang tao te ti tie tong tu tuck tui wa wai wan wang wo wu xi ya yan yang ye yi yin you yu yuan za zi');
const OTHER_ASIAN = set(`thazin nwe phyu khaing kyi naing lwin yadana silva souza almeida kenji myat bich ngan naoki miharu yukino rina ren sota yuto asuka chihiro jomar jericho rommel nenita hla soe hiroki sato ito kenta daiki ryota takumi yamada inoue kimura hayashi matsumoto satoshi tomoko michiko emiko ayumi misaki nanami minh tuan khanh nhung thao trinh vinh khanh thiri nilar nandar yadanar mae santos dizon pascual salazar navarro domingo mercado soriano villareal joselito angelito hiroshi kenji takeshi yuki yui sakura haruto haruka akira naoko keiko tanaka suzuki yamamoto watanabe nakamura kobayashi takahashi thuy thu huong linh phuong hoang duc trang ngoc hieu dung quang kyaw htut zaw thida khin moe myint hlaing thant maung phyo zin sandar dela cruz delacruz liza jhun rizalyn marites jocelyn rowena arnel reynaldo bautista villanueva mendoza ramos aquino dimaculangan`);
const SURNAME = set(`zeng deng zhu luo woon hoo beh yeap khaw khong lwee mui ngoh sum sze tio toa wui yik chok chik fang feng guo han jiang ma peng shen tian wei wen xiao yan yin yu yuan ang aw bay chan chang chen cheng cheong cheung chew chia chiam chiang chin chng choa chong choo chou chow chua chung foo fong gan goh gwee heng ho hong hsu huang kang kho khoo koh kong koo kuah kwa kwan kwek kwok lai lam lau lee leong leow li liang liao liew lim lin liu loh loke low lum mah mak mok neo ng ngiam ngo ong oh
  ooi ou pang peh phang phua poh poon quah quek seah seet seow sia siah sim sng soh soon tan tang tay teh teo tham thng tng toh tok tong toong tsai wang wong woo wu xie xu yam yang yap yee yeo yeoh yew yeung yip yong yuen zhang zhao zheng zhou zhu aung nguyen tran pham santos reyes cruz garcia fernandez pereira desouza rodrigues`);
/** Too close to everyday words to lead a name without clear support. */
const SURNAME_WORD = set('bay chew chin chow foo gan ho hong kang lam lay lee li long low mah oh pang sim soon tan tang teh tong yam yee');
const TITLE = set('mr mrs ms mdm madam encik puan cik kak abang cikgu makcik pakcik ustaz ustazah'), SOFT_TITLE = set('miss dr prof uncle auntie aunty aunt unc bro sis teacher cher akak datuk datin tok kor jie che');
/** Places, food and everyday phrases that fit the pattern of a name and are not one. */
const PHRASES = new RegExp(String.raw`\b(?:ang mo(?: kio)?|choa chu kang|lim chu kang|yio chu kang|toa payoh|boon lay|boon keng|tiong bahru|hong kong|straits times|new york|los angeles|san francisco|hong leong|tampines|bishan|yishun|hougang|sengkang|punggol|woodlands|clementi|ho chi minh|sim lim|tan tock seng|tan kah kee|khoo teck puat|ng teng fong|lee kuan yew|lee kong chian|bukit \w+|tanjong \w+|buona vista|marina (?:bay|south|square|barrage)|hai di lao|haidilao|din tai fung|yong tau foo|siew (?:mai|dai|yoke|pau|yuk)|char (?:siew|kway teow)|bee hoon|hor fun|chee cheong fun|ngoh hiang|tau (?:huay|pok|kwa|geh)|muah chee|kueh \w+|ikan bilis|nasi \w+|roti \w+|milo peng|sheng siong|tai seng|ya kun|boon tong kee|song fa|hai sing|hello world|haji lane|ang ku(?: kueh)?|mustafa cent(?:re|er)|mr coconut|dr pepper|earl grey|ming tian|zao an|wan an|hari raya(?: \w+)?|ya kun|eu tong sen|kim seng|tiong bahru|chin swee|tai (?:chong|gay)|lau pa sat|geylang \w+|pasir \w+|ulu \w+|kwan im|guan yin|mian bao|xue hua piao|bak (?:kut teh|chor mee|kwa)|kopi \w+|teh (?:\w+ )?(?:peng|siew dai|tarik|o|c)|dim sum|xiao long bao|ban mian|mee (?:siam|goreng|rebus|pok|kia)|hokkien mee|wan ?ton|ma la|mala xiang guo|tai (?:chi|tai)|feng shui|gong cha|li hing|kung fu|lin lin|xiao mei|da bao|tabao|si bei|bo jio|bu (?:yao|shi|hao|yong|ke neng|dui|zhi dao)|wah lao|chwee kueh|chai poh|chye poh|kway chap|hae bee hiam|lor (?:mee|bak)|tang yuan|nian gao|zi char|mai (?:lah|liao|kan cheong)|kan cheong|sui bian|hao (?:chi|de|ba)|xiang chi|wo (?:yao|bu|ai)|ni (?:men|de)|ta men|zen me|wei shen me|ying yang|you tiao|qing wen|deng yi|cai poh|tanah merah|pulau \w+|\w+ (?:park|airport|station|library|hospital|museum)|tan leather|yin yang|xin nian|gong xi|kai lan|cai (?:xin|png|fan)|chye (?:tow kway|sim)|jia you|jia lat|wah (?:lau|piang|seh|kao)|ai yo|ai ya|bubble tea|ang pow|ang bao|hong bao|mei you|hen hao|ni hao|zai jian|xie xie|dui bu qi|wei sheng me)\b`.replace(/ /g, '[ \\u00a0\\u202f]'), 'gi');
const STOP = set('a about after again already and any appointment are as asap at be been but by call can cannot come did do does for from get go going got had has have he her here him his how i if in into is it its just la lah leh lor me meh more my need never no not now of on or our out please pls say she should so still that the their them then there they this to today tomorrow too up us very want was we were what when where which who why with yes you your right clean market big');
/** Words that are followed by a person. */
const CALLS = set('ask tell call text msg message whatsapp inform invite nominate remind contact meet thank from dear hi hello hey let put can if tenant landlord friend colleague boss client nephew niece cousin neighbour neighbor helper student');
const LINK = set('d oo bin binte bte bt binti de dela thi van bo');
/** Longest pattern looked at, in words. */
const MAX = 5;
/** Chat words that are in no dictionary, so they are never taken for the rest of a name. */
const CHAT = set('liao lah leh lor sia siah meh hor ah eh wah ar mah hah haha lol omg wth btw fyi tmr tmrw ytd mth nvm idk imo pls plz thx tq alr liddat anot sibei siao shiok sian paiseh chope kena kiasu kiasi makan jalan tapao tabao dabao boleh tak dah nak sudah belum kat kopi teh ok okok abit abt bc bcos cos coz cuz dun dunno dont doesnt didnt cant wont isnt im ive hes shes theyre whats thats wanna gonna gotta lemme gimme asap rn ngl tbh smth sth ppl msg txt jc poly mrt hdb cpf bto nric paynow whatsapp insta tiktok carousell shopee lazada grab gojek foodpanda ntuc bought brought ajak buat pergi dari untuk dengan sama aje je saya kita dia awak kamu');
const stranger = (l: string) => l.length > 2 && !CHAT.has(l) && !STOP.has(l) && !isOrdinary(l) && !/(?:ed|ing|ly)$/.test(l);

interface Word { l: string; a: number; b: number; joined: boolean; cap: boolean }

/** Words that belong to one name starting at `i`, or 0. */
function nameLength(w: Word[], i: number): number {
  const at = (k: number) => k < w.length && (k === i || w[k].joined) ? w[k].l : '';
  const first = at(i), known = isPerson, syllable = (l: string) => SYLLABLE.has(l) || SYLLABLE_WORD.has(l);
  /** "hui min ah": the last word is chat, unless the name goes on after it. */
  const chatter = (k: number) => k > i && at(k) === 'ah' && !syllable(at(k + 1));
  /** Extend over more parts of the same name. */
  const grow = (k: number) => {
    for (;;) {
      // "bin Azman", "de Cruz" and "thi Lan" link to the word after them, whatever it is.
      if (k - i < MAX && LINK.has(at(k)) && at(k + 1) && !STOP.has(at(k + 1))) k += 2;
      else if (chatter(k)) return k - i;
      else if (k - i < MAX && at(k) && !STOP.has(at(k)) && (w[i].cap && w[k].cap || known(at(k)) || SYLLABLE.has(at(k)) || (SURNAME.has(at(k)) && !(SURNAME_WORD.has(at(k)) && STOP.has(at(k + 1)) && at(k) === 'long')) || stranger(at(k)) || at(k) === 'win' && OTHER_ASIAN.has(at(k - 1)))) k++;
      else return k - i;
    }
  };

  if (first === 'ah' && at(i + 1) && SYLLABLE.has(at(i + 1))) return 2;
  // An exclamation in front of a name, not part of it.
  if (first === 'wah' && syllable(at(i + 1)) && syllable(at(i + 2))) return 0;
  if (known(first)) return grow(i + 1);
  if (first === 'le' && OTHER_ASIAN.has(at(i + 1)) || SURNAME.has(first) && at(i + 1) === 'thi') return grow(i + 1 + (first === 'le' ? 1 : 0));
  if (MAYBE.has(first) && at(i + 1) && (known(at(i + 1)) || (SURNAME.has(at(i + 1)) && !(SURNAME_WORD.has(at(i + 1)) && /^(?:will|may|sunny|summer)$/.test(first))))) return grow(i + 2);
  // "grace de silva", "liu wenbo"
  if (MAYBE.has(first) && ['de', 'da', 'bin', 'binte', 'bte'].includes(at(i + 1)) && at(i + 2) && !STOP.has(at(i + 2))) return grow(i + 1);
  if (SURNAME.has(first) && !SURNAME_WORD.has(first) && !syllable(at(i + 1)) && stranger(at(i + 1)) && at(i + 1).length > 3) return grow(i + 2);
  let n = 0, clear = 0;
  const start = SURNAME.has(first) ? 1 : 0;
  let run = 0;
  while (syllable(at(i + run)) && !STOP.has(at(i + run))) run++;
  if (run > 1 && chatter(i + run - 1)) run--;
  // Longer runs are sentences typed in Pinyin, such as "shi bu shi", unless they are capitalised like a name.
  const named = w[i].cap && at(i + 1) && w[i + 1].cap;
  const led = start && (!SURNAME_WORD.has(first) || SYLLABLE.has(at(i + 1)) || SYLLABLE.has(at(i + 2)));
  if (run > 3 || run === 3 && !led && !named) return -run;
  if (named && run >= 2 && !STOP.has(first) && !STOP.has(at(i + 1))) return run;
  while (n < 3 && syllable(at(i + start + n)) && !chatter(i + start + n)) { if (SYLLABLE.has(at(i + start + n))) clear++; n++; }
  if (start && clear && n) return grow(i + 1 + Math.min(n, 2));
  // "tay li na": no clear syllable, but a surname and two that fit.
  if (start && !SURNAME_WORD.has(first) && n >= 2 && !STOP.has(at(i + 1)) && !STOP.has(at(i + 2))) return 3;
  if (start && !SURNAME_WORD.has(first) && (known(at(i + 1)) || MAYBE.has(at(i + 1)) && at(i + 1).length > 3)) return grow(i + 2);
  if (!start && n >= 2 && clear) return grow(i + n);
  return 0;
}

/** Every word that can start a name. Most words are in none of the lists, so one lookup skips them. */
const STARTS = new Set([...GIVEN, ...MAYBE, ...MALAY_INDIAN, ...OTHER_ASIAN, ...SYLLABLE, ...SYLLABLE_WORD, ...SURNAME, ...TITLE, ...SOFT_TITLE]);
const PLAIN_BEFORE = /[\w@/\\.#$=<>]/, PLAIN_AFTER = /[\d_@/\\=(<>]/;

export type Ranges = [number, number][];
/** Where the places and phrases are, worked out once per text and only if something asks. */
export function phrasesIn(t: string): () => Ranges {
  let found: Ranges | undefined;
  return () => {
    if (!found) { const list: Ranges = found = []; each(PHRASES, t, m => list.push([m.index, m.index + m[0].length])); }
    return found;
  };
}
const digitAt = (t: string, i: number) => { const c = t.charCodeAt(i); return c > 47 && c < 58; };
/** "Mei" or "M", not "MEI". */
function capitalised(s: string): boolean {
  const a = s.charCodeAt(0), b = s.charCodeAt(1);
  return a < 128 && (b < 128 || s.length < 2) ? a > 64 && a < 91 && (s.length < 2 || b > 96 && b < 123) : /^\p{Lu}(?:\p{Ll}|$)/u.test(s);
}

const PEOPLE = new Set([...GIVEN, ...MALAY_INDIAN, ...OTHER_ASIAN]), isPerson = (l: string) => PEOPLE.has(l);
/** Is this word on one of the name lists? */
export const isListedName = (w: string) => { const l = plainWord(w); return PEOPLE.has(l) || MAYBE.has(l) || SURNAME.has(l); };

/** Adds the names found to `out`. Titles and words around a name stay readable. */
export function informalNames(t: string, out: Span[], places = phrasesIn(t)): void {
  const words: Word[] = [], plain = !/[^\x00-\x7f]/.test(t), token = plain ? /[a-zA-Z]+/g : /[\p{Script=Latin}]+/gu;
  for (let m; (m = token.exec(t)); ) {
    const a = m.index, b = a + m[0].length, last = words[words.length - 1], c = t.charCodeAt(a - 1);
    // "Phạm" is looked up as "pham".
    const l = (plain ? m[0] : m[0].normalize('NFD').replace(/[^a-zA-Z]/g, '')).toLowerCase();
    // Letters touching a digit belong to an ID.
    const part = digitAt(t, a - 1) || digitAt(t, b);
    words.push({ l: part ? '' : l, a, b, cap: capitalised(m[0]), joined: !!last && a - last.b === 1 && (c === 32 || c === 45 || c === 39 || c === 0x2019 || c === 160 || c === 0x202f) });
  }
  // Parts of an address, a path, code or an ID are not names, and neither are known phrases.
  let skip = 0;
  const allowed = ({ a, b }: Word) => {
    if (a > 0 && PLAIN_BEFORE.test(t[a - 1]) || b < t.length && (PLAIN_AFTER.test(t[b]) || t[b] === '.' && /\w/.test(t[b + 1] ?? ''))) return false;
    const phrases = places();
    while (skip < phrases.length && phrases[skip][1] <= a) skip++;
    return !(skip < phrases.length && phrases[skip][0] <= a);
  };
  /** In other languages nearly every word is unusual, which says nothing. */
  let english: boolean | undefined;
  const mostlyEnglish = () => english ??= words.filter(w => STOP.has(w.l) || isOrdinary(w.l)).length >= words.length * 0.55;
  const add = (from: number, n: number, why: string) => out.push({ start: words[from].a, end: words[from + n - 1].b, kind: 'PERSON', why });
  for (let i = 0; i < words.length; i++) {
    const { l } = words[i], next = words[i + 1];
    // "chiamaka nnadi", "rakib hossain": on no list, but beside a name, or after "ask" or "call".
    if (next?.joined && t.charCodeAt(words[i].a) > 96 && (!STARTS.has(l) || MAYBE.has(l)) && (isPerson(next.l) || i > 0 && words[i].joined && CALLS.has(words[i - 1].l) && stranger(next.l)) && (MAYBE.has(l) || stranger(l)) && mostlyEnglish() && allowed(words[i]) && allowed(next)) {
      const n = 1 + Math.max(nameLength(words, i + 1), words[i + 2]?.joined && (isPerson(words[i + 2].l) || stranger(words[i + 2].l)) ? 2 : 1);
      add(i, n, 'unusual words beside a name'); i += n - 1; continue;
    }
    if (!STARTS.has(l)) continue;
    if (next?.joined && (TITLE.has(l) || SOFT_TITLE.has(l)) && !STOP.has(next.l)) {
      const n = Math.max(0, nameLength(words, i + 1));
      if ((n || SURNAME.has(next.l) || MAYBE.has(next.l) || (TITLE.has(l) && next.l.length > 2)) && allowed(words[i]) && allowed(next)) { add(i + 1, n || 1, 'title such as Mr or Mdm'); i += n || 1; continue; }
    }
    const n = nameLength(words, i);
    if (n < 0) { i -= n + 1; continue; }
    if (n && allowed(words[i])) { add(i, n, 'name in any letter case'); i += n - 1; }
  }
}
