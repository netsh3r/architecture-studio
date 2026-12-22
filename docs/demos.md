# Контур в действии

Раскройте интересующий вопрос. В каждом ролике курсор показывает, куда нажать, а подпись внизу объясняет результат.

Основной пример — оформление заказа во встроенной демонстрации. Для анализа проекта, поиска по SQL и фоновых тестов мы использовали отдельные учебные проекты.

[Архитектура](#архитектура) · [Поток данных](#поток-данных) · [Тесты и изменения](#тесты-и-изменения) · [Быстрый старт](../README.md#быстрый-старт)

## Архитектура

<details>
<summary>Где в коде сервер читает заказы?</summary>

В «Анализе проекта» задайте вопрос и нажмите «Подобрать фрагменты». До отправки в ИИ раскройте «Найдены в коде» и проверьте связь сервера с базой по строке `server.js:3`.

<picture>
  <source media="(prefers-reduced-motion: reduce)" srcset="demos/analysis.png">
  <img src="demos/analysis.gif" alt="В отчёте о связи сервера с SQL открывается строка SELECT * FROM orders.">
</picture>

[Открыть GIF · 19 с](demos/analysis.gif)

</details>

<details>
<summary>Как выделить один запрос среди нескольких?</summary>

Нажмите «4 связи» под блоком «Заказы». Наведите курсор на строку «Хранилище», чтобы увидеть маршрут. Щёлкните по строке, чтобы закрепить подсветку.

<picture>
  <source media="(prefers-reduced-motion: reduce)" srcset="demos/routes.png">
  <img src="demos/routes.gif" alt="Подсветка переключается с входящего HTTPS-запроса на исходящий SQL-запрос и остаётся после ухода курсора.">
</picture>

[Открыть GIF · 12 с](demos/routes.gif)

</details>

<details>
<summary>Как перейти от сервиса к методу?</summary>

Откройте «Заказы» на C2, затем «Входной контракт» на C3. На C4 выберите модуль `orders` и нажмите на метод `toDTO`, чтобы увидеть параметры, результат и код.

<picture>
  <source media="(prefers-reduced-motion: reduce)" srcset="demos/dive.png">
  <img src="demos/dive.gif" alt="Из схемы заказов переходим к вызовам placeOrder и открываем исходный код toDTO.">
</picture>

[Открыть GIF · 14 с](demos/dive.gif)

</details>

<details>
<summary>Как найти таблицу по имени поля?</summary>

Откройте SQL и нажмите «Таблицы». Введите `customer_id` и выберите `orders`. На схеме останутся заказы, покупатели и позиции заказов.

<picture>
  <source media="(prefers-reduced-motion: reduce)" srcset="demos/sql.png">
  <img src="demos/sql.gif" alt="Поиск по внешнему ключу находит orders и показывает прямые связи с customers и order_items.">
</picture>

[Открыть GIF · 14 с](demos/sql.gif)

</details>

## Поток данных

<details>
<summary>Что увидит покупатель после подтверждения заказа?</summary>

В «Сценариях» откройте «Оформление заказа». Если товара хватает, витрина получает HTTP 201, номер заказа и сумму. Если запаса мало, сервер возвращает HTTP 422 и не сохраняет заказ.

<picture>
  <source media="(prefers-reduced-motion: reduce)" srcset="demos/scenario.png">
  <img src="demos/scenario.gif" alt="Шаги от покупателя до проверки остатка и два исхода заказа со ссылками на строки кода.">
</picture>

[Открыть GIF · 12 с](demos/scenario.gif)

</details>

<details>
<summary>Как сравнить данные до и после блока?</summary>

Нажмите «Данные» на схеме и выберите один из трёх цветных потоков. Кнопка «Шаг» продвигает симуляцию на мок-данных без обращения к сервисам.

<picture>
  <source media="(prefers-reduced-motion: reduce)" srcset="demos/mock.png">
  <img src="demos/mock.gif" alt="На схеме движутся три цветные точки. Во втором потоке открываем данные до и после обработки.">
</picture>

[Открыть GIF · 13 с](demos/mock.gif)

</details>

<details>
<summary>Откуда взялась сумма 900 ₽?</summary>

Во вкладке «Поток» выберите две упаковки чая и нажимайте «Шаг». В демопроекте сервер преобразует количество в число, получает из базы цену 450 ₽ и вычисляет сумму 900 ₽.

<picture>
  <source media="(prefers-reduced-motion: reduce)" srcset="demos/flow.png">
  <img src="demos/flow.gif" alt="При каждом шаге меняются активный блок, строка кода и значения полей. В итоге total равно 900.">
</picture>

[Открыть GIF · 16 с](demos/flow.gif)

</details>

<details>
<summary>Как следить за правками в разных файлах?</summary>

На схеме проекта нажмите «Печать кода» и выберите «Следить за изменениями». В примере сначала в `web.js` добавили обработку ошибки, затем в `server.js` изменили сортировку заказов. После каждого сохранения Контур сам открывает изменённый метод и выделяет его блок.

<picture>
  <source media="(prefers-reduced-motion: reduce)" srcset="demos/follow.png">
  <img src="demos/follow.gif" alt="Фокус переключается с функции fetchOrders в веб-интерфейсе на registerOrders в сервере API.">
</picture>

[Открыть GIF · 14 с](demos/follow.gif)

</details>

<details>
<summary>Как читать код рядом со схемой?</summary>

Нажмите «Печать кода», выберите `checkOrder` и включите повтор. Щёлкните по строке с проверкой остатка, чтобы прочитать пояснение. Слева останется выделенным блок «Заказы».

<picture>
  <source media="(prefers-reduced-motion: reduce)" srcset="demos/code.png">
  <img src="demos/code.gif" alt="Справа построчно появляется метод checkOrder, под ним видно пояснение к выбранной строке.">
</picture>

[Открыть GIF · 14 с](demos/code.gif)

</details>

## Тесты и изменения

<details>
<summary>Почему тест прошёл, если сервер вернул HTTP 422?</summary>

В «Потоке» откройте «Тесты» и выберите «Кофе · превышен остаток». Покупатель просит четыре упаковки, на складе три. Тест ожидает отказ и проверяет, что событие не записано в базу и не отправлено в очередь.

<picture>
  <source media="(prefers-reduced-motion: reduce)" srcset="demos/tests.png">
  <img src="demos/tests.gif" alt="Все ожидания совпадают с фактическим результатом. Кнопка «Открыть шаги» ведёт к записи прогона.">
</picture>

[Открыть GIF · 14 с](demos/tests.gif)

</details>

<details>
<summary>Как найти ошибку сразу после правки?</summary>

Включайте «Автотесты» только в доверенном проекте. В учебном примере из расчёта убрали умножение на количество. Контур повторил тест, показал строку `pricing.test.mjs:6` и подтвердил исправление после следующего сохранения.

<picture>
  <source media="(prefers-reduced-motion: reduce)" srcset="demos/watch.png">
  <img src="demos/watch.gif" alt="Фоновый тест сначала проходит, после изменения падает на проверке суммы и снова проходит после исправления.">
</picture>

[Открыть GIF · 21 с](demos/watch.gif)

</details>

<details>
<summary>Как добавить оплату на схему вручную?</summary>

В поле под схемой выберите «Стрелки» и введите `Заказы → Оплата → Банк`. Откройте «Список изменений» в предпросмотре, чтобы сверить новые блоки и связи до применения.

<picture>
  <source media="(prefers-reduced-motion: reduce)" srcset="demos/edit.png">
  <img src="demos/edit.gif" alt="В предпросмотре появляются блоки «Оплата» и «Банк». Список изменений показывает обе новые связи.">
</picture>

[Открыть GIF · 15 с](demos/edit.gif)

</details>

<details>
<summary>Что попадает в ZIP?</summary>

Во вкладке «Проект» выберите Python и откройте `components/Unit_orders.py`. В нём видны зависимости от хранилища и событий. Кнопка ZIP скачивает каркас по схеме. Исходники открытого проекта в архив не входят.

<picture>
  <source media="(prefers-reduced-motion: reduce)" srcset="demos/export.png">
  <img src="demos/export.gif" alt="Меняем язык с JavaScript на Python, проверяем связи в модуле заказов и скачиваем каркас.">
</picture>

[Открыть GIF · 13 с](demos/export.gif)

</details>
