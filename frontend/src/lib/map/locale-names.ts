/** Curated display spellings of place names (data, not UI copy). Keys use Western digits; lookups normalise digits first. */
const pairs = `
جامع عبيس سنة 884هجري|Ubayyes Mosque (884 AH)
جامع النبهان الكلتاوية|Al-Nabhan Al-Kiltawiyya Mosque
جامع سليمان الأيوبي|Sulayman Al-Ayyubi Mosque
جامع البلاط|Al-Balat Mosque
ساحة قاضي عسكر|Qadi Askar Square
موقف باص|Bus stop
موقف حافلة جب القبة|Jubb Al-Qubba Bus Stop
موقف سوق الخميس|Souq Al-Khamis Stop
موقف القصر البلدي|Municipal Palace Stop
موقف الفيض|Al-Fayd Stop
موقف البريد|Post Office Stop
موقف مديرية السياحة|Tourism Directorate Stop
جامع أبي الرجاء|Abi Al-Raja Mosque
جامع المصلى|Al-Musalla Mosque
جامع الرحيمية|Al-Rahimiyya Mosque
جامع حسان بن ثابت|Hassan ibn Thabit Mosque
جامع جمال عبد الناصر|Gamal Abdel Nasser Mosque
جامع البيدر|Al-Baydar Mosque
الحمام_الايوبي|Ayyubid Bathhouse
الحمام الايوبي|Ayyubid Bathhouse
قاعة العرش|Throne Hall
جنينه الفريق|Al-Fariq Garden
جامع أبي حنيفة النعمان|Abu Hanifa Al-Numan Mosque
الجامع الزنكي|Zengid Mosque
قصر الطواشي|Al-Tawashi Palace
جامع الشاذبختية|Al-Shadhbakhtiyya Mosque
مسجد ديروج|Dayruj Mosque
جامع ابو عبدو|Abu Abdo Mosque
خانقاه الفرافرة|Al-Farafra Khanqah
معهد و جامع الشعبانية|Al-Shabaniyya Institute and Mosque
جامع الصروي (جامع البياضة)|Al-Sarawi Mosque (Al-Bayada Mosque)
جامع المستدامية|Al-Mustadamiyya Mosque
باب الأحمر|Bab Al-Ahmar
جامع الشيخ عمر الملندي|Sheikh Omar Al-Mallandi Mosque
جامع الحيّات|Al-Hayyat Mosque
جامع الدباغة - حلب|Al-Dabbagha Mosque, Aleppo
جامع الشيخ شريف|Sheikh Sharif Mosque
جامع العاشورية|Al-Ashuriyya Mosque
حمام و مسبح الصالحية|Al-Salihiyya Bathhouse and Pool
جامع السفاحية|Al-Saffahiyya Mosque
جامع البق|Al-Baq Mosque
المدرسة الصلاحية|Al-Salahiyya School
خان التتن الأول|First Tobacco Khan
مسجد الأشبكية|Al-Ashbakiyya Mosque
مسجد خان الطاف|Khan Al-Taf Mosque
خان الصابون|Khan Al-Sabun
خان التتن الثاني|Second Tobacco Khan
جامع العثمانية|Al-Uthmaniyya Mosque
مدرسة الشيباني|Al-Shibani School
مسجد خان الجمرك|Khan Al-Jumruk Mosque
مطعم أنطاكية|Antakya Restaurant
المسجد الأموي الكبير|Great Umayyad Mosque
جامع الكيزواني|Al-Kizwani Mosque
مسجد الكريمية|Al-Karimiyya Mosque
جامع حسان الثابتي|Hassan Al-Thabiti Mosque
جامع البهرمية|Al-Bahramiyya Mosque
جامع الديري|Al-Dayri Mosque
مسجد الطرسوسي|Al-Tarsusi Mosque
جامع الغندورة|Al-Ghandura Mosque
ساحة بزة|Bazza Square
أسواق حلب القديمة|Old Aleppo Souqs
جامع الموازيني|Al-Mawazini Mosque
جامع القيقان|Al-Qiqan Mosque
جامع سيتة جامع باح سيتة|Sita Mosque (Bah Sita)
سوق السقطية|Souq Al-Saqatiyya
جامع الشعيبية|Al-Shuaybiyya Mosque
باب المقام|Bab Al-Maqam
جامع القرمانيى|Al-Qarmani Mosque
جامع الصروي|Al-Sarawi Mosque
جامع الحموي|Al-Hamawi Mosque
جامع الباب الأحمر|Bab Al-Ahmar Mosque
مسجد العمري|Al-Omari Mosque
جامع العلمية|Al-Alamiyya Mosque
مسجد الأطروش|Al-Utrush Mosque
مسجد التوبة|Al-Tawba Mosque
باب النيرب|Bab Al-Nayrab
جامع السكاكيني (أشق تمر)|Al-Sakakini Mosque (Ashiq Timur)
جامع السوَّاس|Al-Sawwas Mosque
جامع برسين الاثري|Historic Barsin Mosque
جامع النور|Al-Nur Mosque
جامع التوبة|Al-Tawba Mosque
حمام ومطعم وكافتريا باب الاحمر|Bab Al-Ahmar Bathhouse, Restaurant and Cafe
مسجد الشيخ جاكير|Sheikh Jakir Mosque
جامع|Mosque
جامع الساحة التحتانية|Al-Saha Al-Tahtaniyya Mosque
حديقة الصفصافة|Al-Safsafa Park
جامع الطرنطائية|Al-Turantaiyya Mosque
جامع آغا جق|Aghajaq Mosque
ساحة حمد|Hamad Square
جامع البكرجي|Al-Bakrji Mosque
جامع هارون دادا|Harun Dada Mosque
جامع بنقوسا|Banqusa Mosque
جامع قاضي عسكر|Qadi Askar Mosque
معجنات غنوم|Ghannum Pastries
جامع حمزة بك|Hamza Bey Mosque
جامع الزكي|Al-Zaki Mosque
مسجد القحطانية|Al-Qahtaniyya Mosque
جامع الشيخ احمد الترمانيني|Sheikh Ahmad Al-Tarmanini Mosque
جامع سيتة|Sita Mosque
باب الجنان|Bab Al-Jinan
جامع الحدادين|Al-Haddadin Mosque
مسجد صالح الحال|Salih Al-Hal Mosque
جامع النونو|Al-Nunu Mosque
مؤسسة عبود التجارية حجابات الحسناء|Abboud Trading — Al-Hasna Hijabs
منزل حميد صبحي الناصر|Hamid Subhi Al-Nasser House
شارع جمال عبد الناصر|Gamal Abdel Nasser Street
نزلة الجديدة|Al-Jdayde Descent
سوق الزهراوي|Souq Al-Zahrawi
شارع الكيالي|Al-Kayyali Street
شارع خان الحرير|Khan Al-Harir Street
شارع السبع بحرات|Al-Sab Bahrat Street
ساحة السبع بحرات|Al-Sab Bahrat Square
شارع محمد بيك|Muhammad Bey Street
شارع السفاحية|Al-Saffahiyya Street
شارع الهاشميين|Al-Hashimiyyin Street
شارع العريان|Al-Aryan Street
جادة المحتسب|Al-Muhtasib Avenue
تراب الغربا|Turab Al-Ghuraba
شارع البياضة|Al-Bayada Street
شارع باب الأحمر|Bab Al-Ahmar Street
سوق الموازين|Souq Al-Mawazin
شارع الصفصافة|Al-Safsafa Street
صقاق المصرية|Al-Misriyya Alley
شارع القطانة|Al-Qattana Street
شارع النصبة|Al-Nasba Street
جادة صفوان حللي|Safwan Hallali Avenue
جادة الشاكرية|Al-Shakiriyya Avenue
حارة الباشا|Al-Pasha Quarter
نزلة العقبة|Al-Aqaba Descent
جادة السويقة|Al-Suwayqa Avenue
جادة الراعي|Al-Rai Avenue
طلعة القشلة|Al-Qishla Ascent
جادة الأعجام|Al-Ajam Avenue
حارة البستان|Al-Bustan Quarter
حارة الماوردي|Al-Mawardi Quarter
شارع الشعبانية|Al-Shabaniyya Street
حمزة بيك|Hamza Bey
شارع الكلتاوية|Al-Kiltawiyya Street
جادة تراب الغربا2|Turab Al-Ghuraba Avenue 2
شارع اشارات الفردوس|Al-Firdaws Signals Street
شارع القصيلة|Al-Qasila Street
جادة الفريق|Al-Fariq Avenue
شارع باب المقام|Bab Al-Maqam Street
مقبرة محمد بيك|Muhammad Bey Cemetery
مقبرة باب النيرب|Bab Al-Nayrab Cemetery
قصر العدل|Palace of Justice
قسم باب النيرب|Bab Al-Nayrab Station
دوار باب النيرب|Bab Al-Nayrab Roundabout
مجمع الحوم|Al-Hum Complex
جامع الكمالية|Al-Kamaliyya Mosque
جامع أبي يحيى الكواكبي|Abu Yahya Al-Kawakibi Mosque
حديقة القباقيب|Al-Qabaqib Park
مديرية الثقافة|Directorate of Culture
جامع العادلية|Al-Adiliyya Mosque
جامع البادنجكي|Al-Badinjki Mosque
ساحة الحرية|Freedom Square
جامع نور الدين زنكي|Nur Al-Din Zengi Mosque
مسجد|Mosque
جامع ألتون باغ|Altun Bagh Mosque
جامع أغاجق|Aghajaq Mosque
مقبرة القطانة|Al-Qattana Cemetery
مديرية الأوقاف|Directorate of Religious Endowments
الهجرة والجوزات القديمة|Former Immigration and Passports Office
بناية العطر|Al-Itr Building
مدرسة العروبة|Al-Uruba School
الطبابة الشرعية|Forensic Medicine Office
فندق اليرموك|Al-Yarmouk Hotel
مكتب المحامي معن سماقية|Law Office of Maan Samaqiyya
كنيس حلب المركزي|Central Synagogue of Aleppo
القلعة كافيه|Citadel Cafe
ساحة الأوقاف|Religious Endowments Square
جبل حوار|Jabal Hawar
كنيس البندرة|Al Bandara synagogue
معبد إله العاصفة|Temple of the Storm God
حي ابن يعقوب|Ibn Yaqoub district
أصلان دادا|auslan dadah
نهر قويق|Kouwaik River
شارع سوق الهال|Suq Alhal Street
شارع الصحاني|Alsahane Sokağı
شارع حمام التل|Hammam el Tal Street
شارع اليرموك|Yatmouk Street
شارع الضلعة|Ad Dala Street
شارع باب قنسرين|Sharia Bab Qinnesrin
سوق ابن الخشاب|Souq Ibn al Khanshab
سوق باب أنطاكية|Souq Bab Antakia
سوق الفرايين|Souq al Farayn
سوق العطارين|Souq el Attarine
شارع كرم ميري|Kerem Meri Sokağı
سوق الجنفاص|Souq Al Jinfas
سوق الصابون|Souq al Sabun
سوق الحبال|Souq al Hibal
سوق النحاسين|Souq al-Nahaseen
سوق خان الحرير|Souq Khan al Harir
سوق الحراج|Souq el Haraj
سوق الزرب|Souq el Zarb
سوق الطربوش|Souq al Tabush
سوق الجوخ|Souq al Jukh
سوق السقطية|Souq al Saqatiya
شارع محمد فارس|Muhammad Fares Street
شارع باب قنسرين|Bab Qinnasrin Street
شارع الوليد|Al Walid Street
شارع العدسي|Al Adasi Street
شارع رشيد|Rachid Street
خان الصابون|Khan al-Sabun
المصرف العقاري|Real Estate Bank
مكتبة اليرموك|Al Yarmouk Library
مكتب المقابر في حلب|Office for Cemetery in Aleppo
`
  .trim()
  .split('\n')
  .map((line) => line.split('|') as [string, string]);

export const arabicNames = new Map(pairs.map(([ar, en]) => [en.toLowerCase(), ar]));
export const englishNames = new Map(pairs);
