const translations = {
  en: {
    // Tournament setup
    'add_category': '+ Category',
    'my_tournaments': 'My tournaments',
    'new_tournament': 'New tournament',
    'edit_tournament': 'Edit tournament',
    'no_tournament': 'No tournament open',
    'no_tournaments_yet': 'You have no tournaments yet. Create the first one.',
    'tournament_name': 'Tournament name',
    'event_date': 'Date',
    'location': 'Location',
    'organizers': 'Organizers',
    'edit': 'Edit',
    'delete': 'Delete',
    'save': 'Save',
    'saved': 'Saved',
    'tournament_code_hint': 'Judges and the chairman enter it with their PIN',
    'chairman_pin': 'Chairman PIN',
    'chairman_pin_hint': 'For signing in to the chairman page',
    'chairman_pin_rule': 'New PIN (4–8 digits)',
    'set_pin': 'Set PIN',
    'public_results': 'Public results',
    'public_results_hint': 'Anyone with the link can see the results',
    'copy_link': 'Copy link',
    'copied': 'Copied',
    'new_category': 'New category',
    'edit_category': 'Edit category',
    'category_name': 'Category name',
    'dances': 'Dances',
    'judging_system': 'Judging system',
    'finalists': 'Couples in the final',
    'session': 'Session',
    'start_time': 'Start time',
    'min_age': 'Minimum age',
    'max_age': 'Maximum age',
    'delete_category_question': 'Delete this category with its couples and results?',
    'couples': 'Couples',
    'couple': 'Couple',
    'dancer_1': 'First dancer',
    'dancer_2': 'Second dancer (optional)',
    'studio': 'Studio',
    'add_couple': '+ Add',
    'no_couples_yet': 'No couples yet',
    'withdraw': 'Withdraw',
    'withdrawn': 'withdrawn',
    'restore': 'Restore',
    'criteria_scoring_link': 'This category is scored on the criteria page →',
    'confirm_structure_question': 'The chairman has not confirmed this category yet. Confirm it now and start round 1?',
    'confirm_all_question': 'These categories are not confirmed by the chairman yet. Confirm them and give out the numbers?',

    // Start page
    'create_account': 'Create account',
    'organizer_login': 'Organizer Login',
    'have_account': 'Already registered?',
    'no_account': 'No account yet?',
    'your_name': 'Your name',
    'email': 'Email',
    'password': 'Password',
    'password_rule': 'At least 10 characters',
    'judge_tablet_link': 'Go to Adjudicator Tablet →',

    // General
    'logout': 'Logout',
    'confirm': 'Confirm',
    'cancel': 'Cancel',
    'yes': 'Yes',
    'no': 'No',
    'error': 'Error:',
    'success': 'Success',
    'save_changes': 'Save Changes',
    'Final / 1/2 Final': 'Final / 1/2 Final',
    '1/2 Final / 1/4 Final': '1/2 Final / 1/4 Final',
    '1/4 Final / 1/8 Final': '1/4 Final / 1/8 Final',
    '1/8 Final / 1/16 Final': '1/8 Final / 1/16 Final',

    // Chairman Login
    'chairman_login': 'Chairman Login',
    'create_chairman_pin': 'Create Chairman PIN',
    'enter_4_digit_pin': 'Enter your 4-digit PIN.',
    'pin_not_set_msg': 'PIN not set. Create a minimum 4-digit PIN.',
    'log_in': 'Log In',

    // Chairman Dashboard
    'comp_control_panel': 'Competition Control Panel',
    'lock_comp': 'Lock Competition',
    'unlock_comp': 'Unlock Competition',
    'live_categories': 'Live Categories',
    'results': 'Results',
    'settings': 'Settings',
    'active_heats': 'Active Heats',
    'completed_heats': 'Completed Heats',
    'view_scores': 'View Scores',
    'publish_results': 'Publish Results',
    'straight_final': 'Straight Final',
    'semifinal': 'Semifinal',

    // Scrutineer
    'scrutineer_panel': 'Scrutineer Panel',
    'tournaments': 'Tournaments',
    'judges': 'Judges',
    'chairman': 'Chairman',
    'search_categories': 'Search categories...',
    'pending': 'PENDING',
    'active_judging': 'ACTIVE / JUDGING',
    'completed': 'COMPLETED',
    'live_judge_devices': 'LIVE JUDGE DEVICES',
    'no_active_tablets': 'No active tablets...',
    'select_category': 'Select a category',
    'init_round': 'Initialize Round',
    'push_results': 'Push Results',
    'generate_start_numbers': 'Generate Start Numbers',

    // Judges Management
    'judge_management': 'Judge Management',
    'add_judges_msg': 'Add judges and manage their PINs',
    'categories': 'Categories',
    'select_cat_msg': 'Select a category to assign a judging panel',
    'no_judges': 'No judges available',
    'add_judge': '+ Add Judge',
    'edit_judge': 'Edit Judge',
    'judge_role': 'Tournament Role',
    'judge': 'Judge',
    'tablet_pin': 'Tablet PIN code (4 digits)',
    'delete_judge': 'Delete Judge',

    // Judge Tablet
    'tablet_login': 'Tablet Login',
    'tournament_code': 'Tournament code',
    'error_code_required': 'Enter the tournament code',
    'enter_tablet_code': 'Enter your 4-digit tablet code',
    'next_round': 'Next Round',
    'target_count': 'Target count',
    'confirm_and_submit': 'Confirm and Submit',
    'round_start_soon': 'Round will start soon...',
    'wait_for_chairman': 'Please wait for the Chairman and Scrutineer',
    'error_no_active_categories': 'No active categories right now. Please rest!',
    'error_not_scheduled': 'You are not scheduled to judge right now. Please rest!',
    'error_invalid_pin': 'Invalid PIN',
    'competition_locked_msg': 'Competition is locked by the Chairman',
    'next_dance_lbl': 'NEXT DANCE: ',
    'edit_marks_btn': 'Edit Marks',
    'back_to_dances_btn': '← Back to Dances',
    'select_dance_to_judge': 'Select a dance to judge:',
    'confirmed_status': 'Confirmed',
    'signed_status': 'Signed',
    'pending_status': 'Pending',
    'sign_btn': 'Sign',
    'clear_btn': 'Clear',
    'save_signature_btn': 'Save Signature',
    'sign_here_placeholder': 'Sign here…',
    'please_sign_first_err': 'Please sign first',
    'waiting_scrutineer_msg': 'Waiting for the scrutineer to start a round…',
    'not_assigned_round_msg': 'You are not assigned to judge this round.',
    'pin_four_digits_err': 'PIN must be 4 digits',
    'tablet_sync_tooltip': 'Tablet synchronization in progress',
    'job_done': 'Jobs Done'
  },
  ka: {
    // Tournament setup
    'add_category': '+ კატეგორია',
    'my_tournaments': 'ჩემი ტურნირები',
    'new_tournament': 'ახალი ტურნირი',
    'edit_tournament': 'ტურნირის რედაქტირება',
    'no_tournament': 'ტურნირი არ არის გახსნილი',
    'no_tournaments_yet': 'ტურნირები ჯერ არ გაქვთ. შექმენით პირველი.',
    'tournament_name': 'ტურნირის სახელი',
    'event_date': 'თარიღი',
    'location': 'ადგილი',
    'organizers': 'ორგანიზატორები',
    'edit': 'რედაქტირება',
    'delete': 'წაშლა',
    'save': 'შენახვა',
    'saved': 'შენახულია',
    'tournament_code_hint': 'მსაჯებს ეს კოდი PIN-თან ერთად შეჰყავთ',
    'chairman_pin': 'მთავარი მსაჯის PIN',
    'chairman_pin_hint': 'მთავარი მსაჯის გვერდზე შესასვლელად',
    'chairman_pin_rule': 'ახალი PIN (4–8 ციფრი)',
    'set_pin': 'PIN-ის დაყენება',
    'public_results': 'საჯარო შედეგები',
    'public_results_hint': 'ბმულით შედეგებს ყველა ნახავს',
    'copy_link': 'ბმულის კოპირება',
    'copied': 'დაკოპირდა',
    'new_category': 'ახალი კატეგორია',
    'edit_category': 'კატეგორიის რედაქტირება',
    'category_name': 'კატეგორიის სახელი',
    'dances': 'ცეკვები',
    'judging_system': 'შეფასების სისტემა',
    'finalists': 'წყვილები ფინალში',
    'session': 'სესია',
    'start_time': 'დაწყების დრო',
    'min_age': 'მინიმალური ასაკი',
    'max_age': 'მაქსიმალური ასაკი',
    'delete_category_question': 'წაიშალოს ეს კატეგორია წყვილებთან და შედეგებთან ერთად?',
    'couples': 'წყვილები',
    'couple': 'წყვილი',
    'dancer_1': 'პირველი მოცეკვავე',
    'dancer_2': 'მეორე მოცეკვავე (არასავალდებულო)',
    'studio': 'სტუდია',
    'add_couple': '+ დამატება',
    'no_couples_yet': 'წყვილები ჯერ არ არის',
    'withdraw': 'მოხსნა',
    'withdrawn': 'მოხსნილია',
    'restore': 'დაბრუნება',
    'criteria_scoring_link': 'ეს კატეგორია კრიტერიუმების გვერდზე ფასდება →',
    'confirm_structure_question': 'მთავარ მსაჯს ეს კატეგორია ჯერ არ დაუდასტურებია. დავადასტუროთ ახლა და დავიწყოთ პირველი ტური?',
    'confirm_all_question': 'ეს კატეგორიები მთავარ მსაჯს ჯერ არ დაუდასტურებია. დავადასტუროთ და დავარიგოთ ნომრები?',

    // Start page
    'create_account': 'რეგისტრაცია',
    'organizer_login': 'ორგანიზატორის შესვლა',
    'have_account': 'უკვე რეგისტრირებული ხართ?',
    'no_account': 'ჯერ არ გაქვთ ანგარიში?',
    'your_name': 'თქვენი სახელი',
    'email': 'ელფოსტა',
    'password': 'პაროლი',
    'password_rule': 'მინიმუმ 10 სიმბოლო',
    'judge_tablet_link': 'მსაჯის ტაბლეტზე გადასვლა →',

    // General
    'logout': 'გამოსვლა',
    'confirm': 'დიახ',
    'cancel': 'არა',
    'yes': 'დიახ',
    'no': 'არა',
    'error': 'შეცდომა:',
    'success': 'წარმატება',
    'save_changes': 'ცვლილებების შენახვა',
    'Final / 1/2 Final': 'ფინალი / 1/2 ფინალი',
    '1/2 Final / 1/4 Final': '1/2 ფინალი / 1/4 ფინალი',
    '1/4 Final / 1/8 Final': '1/4 ფინალი / 1/8 ფინალი',
    '1/8 Final / 1/16 Final': '1/8 ფინალი / 1/16 ფინალი',

    // Chairman Login
    'chairman_login': 'მთავარი მსაჯის შესვლა',
    'create_chairman_pin': 'მთავარი მსაჯის პინის შექმნა',
    'enter_4_digit_pin': 'შეიყვანეთ 4-ნიშნა პინი.',
    'pin_not_set_msg': 'პინ-კოდი ჯერ არ არის შექმნილი. შექმენით მინიმუმ 4-ნიშნა პინი.',
    'log_in': 'შესვლა',

    // Chairman Dashboard
    'comp_control_panel': 'ტურნირის მართვის პანელი',
    'lock_comp': 'ტურნირის ჩაკეტვა',
    'unlock_comp': 'ტურნირის განბლოკვა',
    'live_categories': 'მიმდინარე კატეგორიები',
    'results': 'შედეგები',
    'settings': 'პარამეტრები',
    'active_heats': 'მიმდინარე ტურები',
    'completed_heats': 'დასრულებული ტურები',
    'view_scores': 'შეფასებების ნახვა',
    'publish_results': 'შედეგების გამოქვეყნება',
    'straight_final': 'პირდაპირ ფინალი',
    'semifinal': 'ნახევარფინალი',

    // Scrutineer
    'scrutineer_panel': 'სკრუტინიორის პანელი',
    'tournaments': 'ტურნირები',
    'judges': 'მსაჯები',
    'chairman': 'ჩეირმენი',
    'search_categories': 'ძებნა...',
    'pending': 'მოლოდინში',
    'active_judging': 'მიმდინარე',
    'completed': 'დასრულებული',
    'live_judge_devices': 'აქტიური ტაბლეტები',
    'no_active_tablets': 'აქტიური ტაბლეტები არ არის...',
    'select_category': 'აირჩიეთ კატეგორია',
    'init_round': 'ტურის დაწყება',
    'push_results': 'შედეგების ატვირთვა',
    'generate_start_numbers': 'ნომრების გენერაცია',

    // Judges Management
    'judge_management': 'მსაჯების მართვა',
    'add_judges_msg': 'დაამატეთ მსაჯები და მართეთ მათი პინები',
    'categories': 'კატეგორიები',
    'select_cat_msg': 'აირჩიეთ კატეგორია მსაჯთა პანელის დასანიშნად',
    'no_judges': 'მსაჯები არ არის',
    'add_judge': '+ მსაჯის დამატება',
    'edit_judge': 'მსაჯის რედაქტირება',
    'judge_role': 'როლი ტურნირზე',
    'judge': 'მსაჯი',
    'tablet_pin': 'ტაბლეტის PIN კოდი (4 ციფრი)',
    'delete_judge': 'მსაჯის წაშლა',

    // Judge Tablet
    'tablet_login': 'ტაბლეტში შესვლა',
    'tournament_code': 'ტურნირის კოდი',
    'error_code_required': 'შეიყვანეთ ტურნირის კოდი',
    'enter_tablet_code': 'შეიყვანეთ ტაბლეტის 4 ციფრიანი კოდი',
    'next_round': 'შემდეგი წრე',
    'target_count': 'შესაფასებელი რაოდენობა',
    'confirm_and_submit': 'დადასტურება და გაგზავნა',
    'round_start_soon': 'წრე მალე დაიწყება...',
    'wait_for_chairman': 'გთხოვთ დაელოდოთ მთავარ მსაჯს და სკრუტინიორს',
    'error_no_active_categories': 'ამჟამად არცერთი კატეგორია არ მიმდინარეობს. შეგიძლიათ დაისვენოთ!',
    'error_not_scheduled': 'ამჟამად არ მიმდინარეობს თქვენი კატეგორია. შეგიძლიათ დაისვენოთ!',
    'error_invalid_pin': 'არასწორი PIN',
    'competition_locked_msg': 'ტურნირი ჩაკეტილია მთავარი მსაჯის მიერ',
    'next_dance_lbl': 'შემდეგი ცეკვა: ',
    'edit_marks_btn': 'ჩასწორება',
    'back_to_dances_btn': '← ცეკვებზე დაბრუნება',
    'select_dance_to_judge': 'აირჩიეთ ცეკვა შესაფასებლად:',
    'confirmed_status': 'დადასტურებულია',
    'signed_status': 'ხელმოწერილია',
    'pending_status': 'მოლოდინში',
    'sign_btn': 'ხელმოწერა',
    'clear_btn': 'გასუფთავება',
    'save_signature_btn': 'ხელმოწერის შენახვა',
    'sign_here_placeholder': 'მოაწერეთ ხელი აქ…',
    'please_sign_first_err': 'გთხოვთ ჯერ მოაწეროთ ხელი',
    'waiting_scrutineer_msg': 'ველოდებით სკრუტინიორს წრის დასაწყებად…',
    'not_assigned_round_msg': 'თქვენ არ ხართ დანიშნული ამ წრის შესაფასებლად.',
    'pin_four_digits_err': 'PIN უნდა იყოს 4 ციფრი',
    'tablet_sync_tooltip': 'მიმდინარეობს ტაბლეტის სინქრონიზაცია',
    'job_done': 'სამუშაო შესრულებულია'
  },
  ru: {
    // Tournament setup
    'add_category': '+ Категория',
    'my_tournaments': 'Мои турниры',
    'new_tournament': 'Новый турнир',
    'edit_tournament': 'Изменить турнир',
    'no_tournament': 'Турнир не открыт',
    'no_tournaments_yet': 'Турниров пока нет. Создайте первый.',
    'tournament_name': 'Название турнира',
    'event_date': 'Дата',
    'location': 'Место',
    'organizers': 'Организаторы',
    'edit': 'Изменить',
    'delete': 'Удалить',
    'save': 'Сохранить',
    'saved': 'Сохранено',
    'tournament_code_hint': 'Судьи вводят его вместе с PIN-кодом',
    'chairman_pin': 'PIN главного судьи',
    'chairman_pin_hint': 'Для входа на страницу главного судьи',
    'chairman_pin_rule': 'Новый PIN (4–8 цифр)',
    'set_pin': 'Задать PIN',
    'public_results': 'Открытые результаты',
    'public_results_hint': 'Результаты увидит любой по ссылке',
    'copy_link': 'Копировать ссылку',
    'copied': 'Скопировано',
    'new_category': 'Новая категория',
    'edit_category': 'Изменить категорию',
    'category_name': 'Название категории',
    'dances': 'Танцы',
    'judging_system': 'Система судейства',
    'finalists': 'Пар в финале',
    'session': 'Отделение',
    'start_time': 'Время начала',
    'min_age': 'Минимальный возраст',
    'max_age': 'Максимальный возраст',
    'delete_category_question': 'Удалить категорию вместе с парами и результатами?',
    'couples': 'Пары',
    'couple': 'Пара',
    'dancer_1': 'Первый танцор',
    'dancer_2': 'Второй танцор (необязательно)',
    'studio': 'Студия',
    'add_couple': '+ Добавить',
    'no_couples_yet': 'Пар пока нет',
    'withdraw': 'Снять',
    'withdrawn': 'снята',
    'restore': 'Вернуть',
    'criteria_scoring_link': 'Эта категория оценивается на странице критериев →',
    'confirm_structure_question': 'Главный судья ещё не подтвердил категорию. Подтвердить сейчас и начать первый тур?',
    'confirm_all_question': 'Эти категории ещё не подтверждены главным судьёй. Подтвердить и раздать номера?',

    // Start page
    'create_account': 'Регистрация',
    'organizer_login': 'Вход организатора',
    'have_account': 'Уже зарегистрированы?',
    'no_account': 'Ещё нет аккаунта?',
    'your_name': 'Ваше имя',
    'email': 'Эл. почта',
    'password': 'Пароль',
    'password_rule': 'Не менее 10 символов',
    'judge_tablet_link': 'Планшет судьи →',

    // General
    'logout': 'Выйти',
    'confirm': 'Подтвердить',
    'cancel': 'Отмена',
    'yes': 'Да',
    'no': 'Нет',
    'error': 'Ошибка:',
    'success': 'Успех',
    'save_changes': 'Сохранить изменения',
    'Final / 1/2 Final': 'Финал / 1/2 Финала',
    '1/2 Final / 1/4 Final': '1/2 Финала / 1/4 Финала',
    '1/4 Final / 1/8 Final': '1/4 Финала / 1/8 Финала',
    '1/8 Final / 1/16 Final': '1/8 Финала / 1/16 Финала',

    // Chairman Login
    'chairman_login': 'Вход для Главного Судьи',
    'create_chairman_pin': 'Создать PIN Главного Судьи',
    'enter_4_digit_pin': 'Введите ваш 4-значный PIN.',
    'pin_not_set_msg': 'PIN не установлен. Создайте PIN (мин. 4 цифры).',
    'log_in': 'Войти',

    // Chairman Dashboard
    'comp_control_panel': 'Панель управления',
    'lock_comp': 'Заблокировать турнир',
    'unlock_comp': 'Разблокировать турнир',
    'live_categories': 'Текущие категории',
    'results': 'Результаты',
    'settings': 'Настройки',
    'active_heats': 'Активные заходы',
    'completed_heats': 'Завершенные заходы',
    'view_scores': 'Посмотреть оценки',
    'publish_results': 'Опубликовать результаты',
    'straight_final': 'Сразу Финал',
    'semifinal': 'Полуфинал',

    // Scrutineer
    'scrutineer_panel': 'Панель Скрутинера',
    'tournaments': 'Турниры',
    'judges': 'Судьи',
    'chairman': 'Главный Судья',
    'search_categories': 'Поиск категорий...',
    'pending': 'ОЖИДАЮТ',
    'active_judging': 'АКТИВНЫЕ',
    'completed': 'ЗАВЕРШЕННЫЕ',
    'live_judge_devices': 'АКТИВНЫЕ ПЛАНШЕТЫ',
    'no_active_tablets': 'Нет активных планшетов...',
    'select_category': 'Выберите категорию',
    'init_round': 'Начать раунд',
    'push_results': 'Отправить результаты',

    // Judges Management
    'judge_management': 'Управление судьями',
    'add_judges_msg': 'Добавляйте судей и управляйте их PIN-кодами',
    'categories': 'Категории',
    'select_cat_msg': 'Выберите категорию для назначения панели судей',
    'no_judges': 'Нет судей',
    'add_judge': '+ Добавить судью',
    'edit_judge': 'Редактировать судью',
    'judge_role': 'Роль на турнире',
    'judge': 'Судья',
    'tablet_pin': 'PIN-код планшета (4 цифры)',
    'delete_judge': 'Удалить судью',

    // Judge Tablet
    'tablet_login': 'Вход в планшет',
    'tournament_code': 'Код турнира',
    'error_code_required': 'Введите код турнира',
    'enter_tablet_code': 'Введите 4-значный код планшета',
    'next_round': 'Следующий раунд',
    'target_count': 'Целевое количество',
    'confirm_and_submit': 'Подтвердить и Отправить',
    'round_start_soon': 'Раунд скоро начнется...',
    'wait_for_chairman': 'Пожалуйста, ожидайте Главного Судью и Скрутинера',
    'error_no_active_categories': 'Сейчас нет активных категорий. Можете отдохнуть!',
    'error_not_scheduled': 'Вам не назначено судить сейчас. Можете отдохнуть!',
    'error_invalid_pin': 'Неверный PIN-код',
    'competition_locked_msg': 'Турнир заблокирован Главным Судьей',
    'next_dance_lbl': 'СЛЕДУЮЩИЙ ТАНЕЦ: ',
    'edit_marks_btn': 'Исправить',
    'back_to_dances_btn': '← Вернуться к танцам',
    'select_dance_to_judge': 'Выберите танец для оценки:',
    'confirmed_status': 'Подтверждено',
    'signed_status': 'Подписано',
    'pending_status': 'Ожидает',
    'sign_btn': 'Подписать',
    'clear_btn': 'Очистить',
    'save_signature_btn': 'Сохранить подпись',
    'sign_here_placeholder': 'Подпишите здесь…',
    'please_sign_first_err': 'Пожалуйста, сначала подпишите',
    'waiting_scrutineer_msg': 'Ожидание скрутинера для начала раунда…',
    'not_assigned_round_msg': 'Вы не назначены на этот раунд.',
    'pin_four_digits_err': 'PIN должен состоять из 4 цифр',
    'tablet_sync_tooltip': 'Синхронизация планшета',
    'job_done': 'Работа выполнена'
  }
};

let currentLang = localStorage.getItem('tm_lang')
  || ['ka', 'ru'].find((l) => (navigator.language || '').toLowerCase().startsWith(l)) || 'en';

window.setLanguage = function(lang) {
  if (!translations[lang]) lang = 'en';
  currentLang = lang;
  localStorage.setItem('tm_lang', lang);
  updatePageTranslations();
  
  // Custom event to trigger re-renders if necessary
  window.dispatchEvent(new Event('languageChanged'));
};

window.t = function(key) {
  const dict = translations[currentLang] || translations['en'];
  return dict[key] || translations['en'][key] || key;
};

function updatePageTranslations() {
  document.documentElement.lang = currentLang;
  const dict = translations[currentLang] || translations['en'];
  
  // 1. Explicit data-i18n attributes
  document.querySelectorAll('[data-i18n]').forEach(el => {
    const key = el.getAttribute('data-i18n');
    if (el.tagName === 'INPUT' && el.type === 'button') {
      el.value = t(key);
    } else if (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA') {
      el.placeholder = t(key);
    } else {
      if (el.hasAttribute('data-i18n-html')) {
        el.innerHTML = t(key);
      } else {
        el.textContent = t(key);
      }
    }
  });

  // 2. Auto-translate exact text matches (very useful for static HTML)
  // Build a reverse lookup from English string to key
  const reverseEn = {};
  for (const k in translations.en) {
    reverseEn[translations.en[k]] = k;
  }

  function walkAndTranslate(node) {
    if (node.nodeType === Node.TEXT_NODE) {
      const originalText = node.nodeValue.trim();
      if (originalText && reverseEn[originalText]) {
        // We found an exact match to an English string!
        // Save the key on the parent element so we can re-translate it later if language changes
        if (node.parentElement && !node.parentElement.hasAttribute('data-i18n')) {
            node.parentElement.setAttribute('data-i18n', reverseEn[originalText]);
            node.nodeValue = t(reverseEn[originalText]);
        }
      }
    } else if (node.nodeType === Node.ELEMENT_NODE) {
      // Also auto-translate placeholders
      if ((node.tagName === 'INPUT' || node.tagName === 'TEXTAREA') && node.placeholder) {
        if (reverseEn[node.placeholder]) {
           node.setAttribute('data-i18n', reverseEn[node.placeholder]);
           node.placeholder = t(reverseEn[node.placeholder]);
        }
      }
      // Skip script, style, and already translated elements
      if (node.tagName !== 'SCRIPT' && node.tagName !== 'STYLE' && !node.hasAttribute('data-i18n')) {
        for (let i = 0; i < node.childNodes.length; i++) {
          walkAndTranslate(node.childNodes[i]);
        }
      }
    }
  }
  
  walkAndTranslate(document.body);
}

// Georgian has no upper case in running text; browsers would show rare capital glyphs
const georgianCase = document.createElement('style');
georgianCase.textContent = 'html[lang="ka"] * { text-transform: none !important; }';
document.head.appendChild(georgianCase);

// Add UI Switcher automatically
document.addEventListener('DOMContentLoaded', () => {
  if (window.location.pathname.includes('/judge.html') || window.location.pathname.endsWith('/judge') || document.getElementById('judge-tablet-layout')) {
    updatePageTranslations();
    return;
  }
  const switcher = document.createElement('div');
  switcher.id = 'language-switcher-widget';
  switcher.style.cssText = 'position:fixed; bottom:20px; right:20px; z-index:999999; display:flex; flex-direction:column-reverse; gap:8px; background:rgba(0,0,0,0.7); padding:8px; border-radius:30px; backdrop-filter:blur(10px); border:1px solid rgba(255,255,255,0.15); transition:all 0.3s ease; align-items:center; height: 36px; overflow:hidden; box-shadow: 0 10px 25px rgba(0,0,0,0.5);';
  
  const langs = [
    { code: 'en', flag: '🇬🇧', title: 'English' },
    { code: 'ka', flag: '🇬🇪', title: 'ქართული' },
    { code: 'ru', flag: '🇷🇺', title: 'Русский' }
  ];
  
  switcher.onmouseenter = () => { switcher.style.height = (16 + langs.length * 36) + 'px'; };
  switcher.onmouseleave = () => { switcher.style.height = '36px'; };

  function renderButtons() {
    switcher.innerHTML = '';
    
    // Sort so current language is at the bottom (first in column-reverse)
    const sorted = [...langs].sort((a, b) => {
      if (a.code === currentLang) return -1;
      if (b.code === currentLang) return 1;
      return 0;
    });

    sorted.forEach(l => {
      const btn = document.createElement('button');
      btn.textContent = l.flag;
      btn.title = l.title;
      const isCurrent = currentLang === l.code;
      btn.style.cssText = `background:none; border:none; cursor:pointer; font-size:20px; width:36px; height:36px; display:flex; align-items:center; justify-content:center; padding:0; filter: ${isCurrent ? 'grayscale(0)' : 'grayscale(0.8) opacity(0.7)'}; transition:all 0.2s; border-radius:50%;`;
      
      btn.onmouseenter = () => { if (!isCurrent) btn.style.filter = 'grayscale(0) opacity(1)'; };
      btn.onmouseleave = () => { if (!isCurrent) btn.style.filter = 'grayscale(0.8) opacity(0.7)'; };
      
      btn.onclick = () => {
        setLanguage(l.code);
        renderButtons(); // Re-render to put new current lang at bottom
        switcher.style.height = '36px'; // Collapse on click
      };
      switcher.appendChild(btn);
    });
  }
  
  renderButtons();
  // A page with a place for it shows the switcher there, not over its content
  const slot = document.querySelector('[data-lang-slot]');
  if (slot) {
    switcher.style.position = 'absolute';
    switcher.style.bottom = 'auto';
    switcher.style.top = switcher.style.right = '0';
    switcher.style.flexDirection = 'column';
    slot.style.cssText = 'position:relative;width:54px;height:54px;flex:none';
    slot.appendChild(switcher);
  } else document.body.appendChild(switcher);
  updatePageTranslations();
});
